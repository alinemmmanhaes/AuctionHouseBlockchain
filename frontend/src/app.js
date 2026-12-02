/* ============================================================================
 * app.js — lógica do front-end (ethers.js v5 + MetaMask).
 *
 * VISÃO GERAL DO FLUXO
 *  1. Ao abrir a página, lemos a Factory via RPC público (sem precisar de carteira)
 *     e desenhamos um cartão para cada leilão em getDeployedAuctions().
 *  2. "Conectar carteira" liga a MetaMask e garante que ela está na Sepolia.
 *     Só então é possível ESCREVER na blockchain (criar leilão, dar lance, etc.).
 *  3. Escutamos EVENTOS dos contratos (AuctionCreated, SwitchHighestBid, AuctionEnded).
 *     Quando chegam, atualizamos o cartão, registramos no log e fazemos o cartão "pulsar".
 *
 * LEITURA x ESCRITA (conceito central)
 *  - Provider  = conexão SOMENTE LEITURA com a rede (consultas e eventos).
 *  - Signer    = a carteira do usuário, que ASSINA transações (gasta gás/ETH).
 *  Por isso existem dois "modos" de contrato abaixo: um ligado ao provider (ler)
 *  e outro ligado ao signer (escrever).
 * ========================================================================== */
"use strict";

/* ----------------------------------------------------------------------------
 * 1. CONFIGURAÇÃO E ESTADO GLOBAL
 * -------------------------------------------------------------------------- */

// Valores definidos em config.js
const { FACTORY_ADDRESS, CHAIN_ID, CHAIN_ID_HEX, CHAIN_NAME, RPC_URL, EXPLORER } = window.CONFIG;

// Provider somente-leitura: funciona mesmo sem MetaMask instalada.
const readProvider = new ethers.providers.JsonRpcProvider(RPC_URL);

// Instância da Factory para LEITURA e para ESCUTAR eventos.
const factoryRead = new ethers.Contract(FACTORY_ADDRESS, window.FACTORY_ABI, readProvider);

// Preenchidos quando o usuário conecta a carteira.
let web3Provider = null; // provider da MetaMask
let signer = null;       // quem assina as transações
let account = null;      // endereço da conta conectada (formato checksum)

// Mapa endereço-do-leilão -> objeto "card" (contrato, dados, elementos da tela).
// Serve também para evitar desenhar o mesmo leilão duas vezes.
const cards = new Map();

/* ----------------------------------------------------------------------------
 * 2. UTILITÁRIOS
 * -------------------------------------------------------------------------- */

const $ = (id) => document.getElementById(id);

/**
 * Cria um elemento HTML.
 * SEGURANÇA: os filhos são adicionados com append(), que insere TEXTO PURO.
 * Isso é importante porque o nome do item é digitado por qualquer usuário na
 * blockchain; usar innerHTML permitiria injetar HTML/JS (ataque XSS).
 */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") el.className = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((c) => c !== null && c !== undefined));
  return el;
}

// Encurta um endereço: 0x1234…abcd
const short = (addr) => `${addr.slice(0, 6)}…${addr.slice(-4)}`;

// Converte wei (BigNumber) para ETH legível, sem zeros desnecessários.
const fmtEth = (wei) => ethers.utils.formatEther(wei).replace(/\.0$/, "");

// 0x0000…0000 significa "ninguém" (nenhum lance ainda).
const isZero = (addr) => addr === ethers.constants.AddressZero;

// Segundos -> "1d 02:03:04", "02:03:04" ou "03:04"
function fmtDuration(totalSeconds) {
  const s = Math.max(0, totalSeconds);
  const d = Math.floor(s / 86400);
  const hh = String(Math.floor((s % 86400) / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  if (d > 0) return `${d}d ${hh}:${mm}:${ss}`;
  return s >= 3600 ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
}

// Mensagem rápida no rodapé. `txHash` (opcional) adiciona um link para o Etherscan.
let toastTimer = null;
function notify(message, isError = false, txHash = null) {
  const toast = $("toast");
  toast.textContent = message;
  if (txHash) {
    toast.append(" ", h("a", { href: `${EXPLORER}/tx/${txHash}`, target: "_blank", rel: "noopener" }, "Ver transação"));
  }
  toast.className = isError ? "error" : "";
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), isError ? 9000 : 5000);
}

/**
 * Extrai uma mensagem legível de um erro do ethers/MetaMask.
 * Quando um `require` do contrato falha, o motivo (em português, definido no
 * Solidity) vem dentro de e.reason ou e.error.message.
 */
function readError(e) {
  if (e.code === 4001 || e.code === "ACTION_REJECTED") return "Transação cancelada na carteira.";
  const raw = e.reason || e.error?.message || e.data?.message || e.message || "Erro desconhecido.";
  // Remove prefixos técnicos, deixando só a mensagem do require().
  return raw
    .replace(/^.*execution reverted:?\s*/i, "")
    .replace(/^VM Exception while processing transaction: reverted with reason string\s*/i, "")
    .replace(/^'|'$/g, "");
}

// Adiciona uma linha no topo do log "Atividade ao vivo" (máx. 30 itens).
function logEvent(text) {
  const log = $("event-log");
  // Remove o texto inicial "Aguardando eventos…" na primeira vez.
  if (log.firstElementChild?.classList.contains("muted")) log.firstElementChild.remove();
  const time = new Date().toLocaleTimeString("pt-BR");
  log.prepend(h("li", {}, h("time", {}, time), text));
  while (log.children.length > 30) log.lastElementChild.remove();
}

/* ----------------------------------------------------------------------------
 * 3. CARTEIRA (MetaMask) E REDE
 * -------------------------------------------------------------------------- */

// Atualiza o botão e o "chip" de rede no topo conforme o estado atual.
async function paintWalletUI() {
  const btn = $("connect-btn");
  const chip = $("net-chip");

  if (!account) {
    btn.textContent = "Conectar carteira";
    btn.disabled = false;
    chip.hidden = true;
    return;
  }

  btn.textContent = short(account);
  btn.disabled = true; // já conectado; só mostra a conta
  const { chainId } = await web3Provider.getNetwork();
  const ok = chainId === CHAIN_ID;
  chip.hidden = false;
  chip.className = `chip ${ok ? "ok" : "bad"}`;
  chip.textContent = ok ? CHAIN_NAME : "Rede errada";
}

/**
 * Conecta a MetaMask.
 * eth_requestAccounts abre o pop-up pedindo permissão ao usuário.
 */
async function connectWallet() {
  if (!window.ethereum) {
    throw new Error("Nenhuma carteira encontrada. Instale a extensão MetaMask.");
  }
  // "any" permite que o provider continue válido se o usuário trocar de rede.
  web3Provider = new ethers.providers.Web3Provider(window.ethereum, "any");
  const accounts = await web3Provider.send("eth_requestAccounts", []);
  account = ethers.utils.getAddress(accounts[0]); // normaliza para checksum
  signer = web3Provider.getSigner();
  await paintWalletUI();
  await refreshAllCards(); // atualiza saldos pendentes (pendingReturns) da conta
}

/**
 * Garante que a MetaMask está na Sepolia; se não estiver, pede a troca.
 * Código 4902 = a rede ainda não existe na carteira, então pedimos para adicioná-la.
 */
async function ensureSepolia() {
  const { chainId } = await web3Provider.getNetwork();
  if (chainId === CHAIN_ID) return;

  try {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: CHAIN_ID_HEX }],
    });
  } catch (e) {
    if (e.code !== 4902) throw e;
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: CHAIN_ID_HEX,
        chainName: "Sepolia",
        nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
        rpcUrls: [RPC_URL],
        blockExplorerUrls: [EXPLORER],
      }],
    });
  }
  await paintWalletUI();
}

// Chamada antes de qualquer transação: conecta (se preciso) e confere a rede.
async function ensureWallet() {
  if (!signer) await connectWallet();
  await ensureSepolia();
}

/**
 * Executa uma transação com o ciclo completo de feedback ao usuário:
 *   pedir assinatura -> enviada (hash) -> confirmada em bloco (tx.wait) -> sucesso/erro.
 * @param {HTMLButtonElement} button  botão que dispara a ação (fica desabilitado durante o envio)
 * @param {Function} action           recebe o signer e devolve a transação enviada
 * @param {string} okMessage          mensagem exibida após a confirmação
 */
async function sendTx(button, action, okMessage) {
  button.disabled = true;
  try {
    await ensureWallet();
    notify("Confirme a transação na carteira…");
    const tx = await action(signer);
    notify("Transação enviada. Aguardando confirmação…", false, tx.hash);
    await tx.wait(); // espera o bloco que contém a transação
    notify(okMessage, false, tx.hash);
    return true;
  } catch (e) {
    notify(readError(e), true);
    return false;
  } finally {
    button.disabled = false;
    paintAllCards(); // reavalia quais botões devem ficar habilitados
  }
}

/* ----------------------------------------------------------------------------
 * 4. CARTÃO DE LEILÃO (um por contrato Auction)
 * -------------------------------------------------------------------------- */

/**
 * Cria o cartão (HTML + objeto de estado) de um leilão e o registra no mapa `cards`.
 * O HTML é criado UMA vez; depois só o conteúdo de texto muda (função paintCard).
 * Assim o campo de lance não perde o que o usuário digitou a cada atualização.
 */
function createCard(address) {
  const card = {
    address,
    contract: new ethers.Contract(address, window.AUCTION_ABI, readProvider), // leitura + eventos
    data: null,                          // preenchido por refreshCard()
    pending: ethers.constants.Zero,      // valor que a conta conectada pode sacar
    listening: false,                    // já assinamos os eventos deste contrato?
  };

  const ui = {
    title: h("h3"),
    badge: h("span", { class: "badge" }),
    price: h("p", { class: "price" }),
    leader: h("p", { class: "muted" }),
    clock: h("p", { class: "clock" }),
    bidInput: h("input", { type: "number", min: "0", step: "any", "aria-label": "Valor do lance em ETH" }),
    bidBtn: h("button", { class: "primary", type: "button" }, "Dar lance"),
    endBtn: h("button", { type: "button" }, "Encerrar leilão"),
    withdrawBtn: h("button", { type: "button" }),
    hint: h("p", { class: "hint" }),
    meta: h("p", { class: "meta" }),
  };
  card.ui = ui;

  // ---- Ação: dar lance -> Auction.bid() enviando ETH junto ----
  ui.bidBtn.addEventListener("click", async () => {
    let value;
    try {
      value = ethers.utils.parseEther(ui.bidInput.value || "0"); // ETH -> wei
    } catch {
      return notify("Informe um valor válido em ETH.", true);
    }
    // Validação no cliente para poupar gás: o contrato exige lance MAIOR que o atual.
    if (value.lte(card.data.highestBid)) {
      return notify(`O lance precisa ser maior que ${fmtEth(card.data.highestBid)} ETH.`, true);
    }
    const ok = await sendTx(
      ui.bidBtn,
      (s) => new ethers.Contract(address, window.AUCTION_ABI, s).bid({ value }),
      "Lance registrado!"
    );
    if (ok) ui.bidInput.value = "";
    await refreshCard(card);
  });

  // ---- Ação: encerrar -> AuctionFactory.resolveAuction(endereço) ----
  // A Factory é quem chama endAuction() no filho (modifier onlyFactory).
  ui.endBtn.addEventListener("click", async () => {
    await sendTx(
      ui.endBtn,
      (s) => new ethers.Contract(FACTORY_ADDRESS, window.FACTORY_ABI, s).resolveAuction(address),
      "Leilão encerrado."
    );
    await refreshCard(card);
  });

  // ---- Ação: sacar saldo pendente -> Auction.withdraw() ----
  ui.withdrawBtn.addEventListener("click", async () => {
    await sendTx(
      ui.withdrawBtn,
      (s) => new ethers.Contract(address, window.AUCTION_ABI, s).withdraw(),
      "Saque realizado."
    );
    await refreshCard(card);
  });

  card.el = h(
    "article", { class: "card" },
    h("div", { class: "card-head" }, ui.title, ui.badge),
    ui.price,
    ui.leader,
    ui.clock,
    h("div", { class: "actions" }, ui.bidInput, ui.bidBtn, ui.endBtn, ui.withdrawBtn),
    ui.hint,
    ui.meta
  );

  cards.set(address, card);
  return card;
}

/**
 * Lê o estado atual do contrato na blockchain e guarda em card.data.
 * getAuctionDetails() devolve tudo numa única chamada RPC (mais rápido que 6 chamadas).
 */
async function refreshCard(card) {
  const [seller, itemName, endTime, highestBidder, highestBid, ended] =
    await card.contract.getAuctionDetails();
  card.data = { seller, itemName, endTime: endTime.toNumber(), highestBidder, highestBid, ended };

  // Saldo que a conta conectada pode sacar (lances superados que não foram reembolsados).
  card.pending = account ? await card.contract.pendingReturns(account) : ethers.constants.Zero;

  paintCard(card);
  listenToCard(card);
}

const refreshAllCards = () => Promise.all([...cards.values()].map(refreshCard));
const paintAllCards = () => cards.forEach(paintCard);

/**
 * Desenha o estado do cartão a partir de card.data.
 * Roda a cada segundo (relógio) e após cada atualização/evento.
 */
function paintCard(card) {
  const d = card.data;
  if (!d) return;
  const { ui } = card;

  // Estado do leilão: aberto -> aguardando encerramento -> encerrado
  const now = Math.floor(Date.now() / 1000);
  const expired = now >= d.endTime;
  const state = d.ended ? "ended" : expired ? "closing" : "open";

  const hasBid = !isZero(d.highestBidder);
  const isSeller = !!account && account === d.seller;

  // Título e preço (o destaque do cartão)
  ui.title.textContent = d.itemName;
  ui.price.replaceChildren(fmtEth(d.highestBid), " ", h("small", {}, "ETH"));

  // Quem lidera
  ui.leader.textContent = state === "ended"
    ? (hasBid ? `Vendido para ${short(d.highestBidder)}` : "Encerrado sem lances")
    : (hasBid ? `Maior lance de ${short(d.highestBidder)}` : "Sem lances — este é o preço inicial");

  // Selo de estado + relógio
  const labels = { open: "Aberto", closing: "Aguardando encerramento", ended: "Encerrado" };
  ui.badge.textContent = labels[state];
  ui.badge.className = `badge ${state}`;
  ui.clock.textContent = state === "open"
    ? `Termina em ${fmtDuration(d.endTime - now)}`
    : state === "closing" ? "Prazo finalizado" : "";

  // Quais controles aparecem em cada estado
  ui.bidInput.hidden = ui.bidBtn.hidden = state !== "open";
  ui.endBtn.hidden = state !== "closing" || !isSeller;
  ui.bidBtn.disabled = isSeller;                 // o contrato recusa lances do vendedor
  ui.bidInput.disabled = isSeller;
  ui.bidInput.placeholder = `> ${fmtEth(d.highestBid)} ETH`;

  // Saque: só aparece se a conta conectada tem saldo retido
  ui.withdrawBtn.hidden = card.pending.isZero();
  ui.withdrawBtn.textContent = `Sacar ${fmtEth(card.pending)} ETH`;

  // Dica contextual
  ui.hint.textContent =
    state === "closing" && !isSeller ? "Aguardando o vendedor encerrar o leilão."
      : state !== "open" ? ""
      : isSeller ? "Você é o vendedor deste leilão e não pode dar lances."
      : !account ? "Conecte a carteira ao dar o primeiro lance."
      : "";

  // Rodapé: vendedor e link para o contrato no Etherscan
  ui.meta.replaceChildren(
    `Vendedor ${short(d.seller)} · `,
    h("a", { href: `${EXPLORER}/address/${card.address}`, target: "_blank", rel: "noopener" }, "contrato")
  );
}

// Relógio: reavalia todos os cartões a cada segundo (contagem regressiva e mudança de estado).
setInterval(paintAllCards, 1000);

// Efeito visual curto quando um evento on-chain altera o cartão.
function pulse(card) {
  card.el.classList.remove("pulse");
  void card.el.offsetWidth; // força o navegador a reiniciar a animação
  card.el.classList.add("pulse");
}

/* ----------------------------------------------------------------------------
 * 5. EVENTOS DOS CONTRATOS (requisito do projeto)
 *
 * Eventos são "logs" que o contrato grava na blockchain. O front-end assina
 * (.on) e o ethers avisa quando um novo log aparece, sem recarregar a página.
 * -------------------------------------------------------------------------- */

/**
 * Assina os eventos de UM leilão. Chamada uma única vez por contrato (flag `listening`).
 */
function listenToCard(card) {
  if (card.listening || card.data.ended) return; // leilão encerrado não emite mais eventos
  card.listening = true;
  const name = () => card.data?.itemName ?? short(card.address);

  // Um novo lance passou a ser o maior.
  // Argumentos = parâmetros do evento no Solidity (SwitchHighestBid).
  card.contract.on("SwitchHighestBid", async (bidder, amount) => {
    logEvent(`${short(bidder)} deu lance de ${fmtEth(amount)} ETH em "${name()}".`);
    await refreshCard(card); // relê o estado: novo preço, novo líder, saldo pendente
    pulse(card);
  });

  // O leilão foi encerrado e o valor foi repassado ao vendedor.
  card.contract.on("AuctionEnded", async (winner, amount) => {
    logEvent(isZero(winner)
      ? `"${name()}" encerrou sem lances.`
      : `"${name()}" encerrou: ${short(winner)} venceu com ${fmtEth(amount)} ETH.`);
    await refreshCard(card);
    pulse(card);
  });
}

/**
 * Escuta a FACTORY: quando alguém cria um leilão, o cartão novo aparece sozinho
 * para todos os usuários com a página aberta.
 */
function listenToFactory() {
  factoryRead.on("AuctionCreated", async (auction, item, seller) => {
    logEvent(`${short(seller)} criou o leilão "${item}".`);
    if (cards.has(auction)) return; // já desenhado (ex.: logo após criarmos pelo formulário)
    await addAuction(auction, { atTop: true });
    pulse(cards.get(auction));
  });
}

/* ----------------------------------------------------------------------------
 * 6. LISTA DE LEILÕES
 * -------------------------------------------------------------------------- */

// Cria o cartão, coloca na tela e carrega seus dados.
async function addAuction(address, { atTop = false } = {}) {
  if (cards.has(address)) return;
  const card = createCard(address);
  const list = $("auction-list");
  atTop ? list.prepend(card.el) : list.append(card.el);
  $("empty-state").hidden = true;
  await refreshCard(card);
}

/**
 * Lê getDeployedAuctions() e desenha os leilões que ainda não estão na tela.
 * O array vem do mais antigo para o mais novo; invertemos para mostrar o mais novo primeiro.
 */
async function syncAuctions() {
  const addresses = await factoryRead.getDeployedAuctions();
  const missing = [...addresses].reverse().filter((a) => !cards.has(a));
  await Promise.all(missing.map((a) => addAuction(a)));
  $("empty-state").hidden = cards.size > 0;
}

/* ----------------------------------------------------------------------------
 * 7. FORMULÁRIO "NOVO LEILÃO" -> AuctionFactory.createAuction()
 * -------------------------------------------------------------------------- */

$("create-form").addEventListener("submit", async (event) => {
  event.preventDefault(); // evita recarregar a página

  const name = $("item-name").value.trim();
  const duration = Number($("duration").value);
  let price;
  try {
    price = ethers.utils.parseEther($("start-price").value || "0"); // ETH -> wei
  } catch {
    return notify("Preço inicial inválido.", true);
  }

  // Mesmas regras do contrato (a Factory também as valida com require).
  if (!name) return notify("Informe o nome do item.", true);
  if (price.lte(0)) return notify("O preço inicial deve ser maior que 0.", true);
  if (!Number.isInteger(duration) || duration <= 0) return notify("A duração deve ser um número inteiro de minutos maior que 0.", true);

  const ok = await sendTx(
    $("create-btn"),
    (s) => new ethers.Contract(FACTORY_ADDRESS, window.FACTORY_ABI, s).createAuction(name, price, duration),
    "Leilão criado!"
  );

  if (ok) {
    $("create-form").reset();
    await syncAuctions(); // mostra o novo leilão sem esperar o evento
  }
});

/* ----------------------------------------------------------------------------
 * 8. BOTÃO CONECTAR E REAÇÃO A MUDANÇAS NA CARTEIRA
 * -------------------------------------------------------------------------- */

$("connect-btn").addEventListener("click", async () => {
  try {
    await connectWallet();
    await ensureSepolia();
  } catch (e) {
    notify(readError(e), true);
  }
});

if (window.ethereum) {
  // O usuário trocou de conta (ou desconectou) dentro da MetaMask.
  window.ethereum.on("accountsChanged", async (accounts) => {
    account = accounts.length ? ethers.utils.getAddress(accounts[0]) : null;
    signer = accounts.length ? web3Provider.getSigner() : null;
    await paintWalletUI();
    await refreshAllCards();
  });
  // O usuário trocou de rede: só atualiza o aviso de rede.
  window.ethereum.on("chainChanged", () => account && paintWalletUI());
}

/* ----------------------------------------------------------------------------
 * 9. INICIALIZAÇÃO
 * -------------------------------------------------------------------------- */

(async function init() {
  // Sem endereço válido em config.js não há o que carregar.
  if (!ethers.utils.isAddress(FACTORY_ADDRESS) || isZero(FACTORY_ADDRESS)) {
    $("config-warning").hidden = false;
    $("empty-state").hidden = false;
    return;
  }
  try {
    await syncAuctions();   // 1) desenha os leilões existentes
    listenToFactory();      // 2) passa a ouvir novos leilões
  } catch (e) {
    notify(`Não foi possível ler a Factory: ${readError(e)}`, true);
  }
})();
