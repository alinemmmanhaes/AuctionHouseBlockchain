// Importa a biblioteca de asserções Chai (usada para expect(...).to.equal, to.emit, to.be.revertedWith, etc.)
const { expect } = require("chai");
// Importa o objeto ethers injetado pelo Hardhat (usado para deploy, conversão de ETH e manipulação de contas)
const { ethers } = require("hardhat");
// Importa o helper de rede do Hardhat para avançar o relógio da blockchain (block.timestamp) nos testes de prazo
const { time } = require("@nomicfoundation/hardhat-network-helpers");

// Bloco principal que agrupa toda a suíte de testes unitários do contrato filho (Auction)
describe("Auction contract", function () {
  // Variáveis compartilhadas entre todos os blocos de teste (recriadas a cada `it` pelo beforeEach)
  let AuctionFactory, auctionFactory;
  let Auction, auction;
  // Contas simuladas fornecidas pela rede local do Hardhat
  let owner, seller, bidder1, bidder2, stranger;

  // Constantes padrão usadas na criação dos leilões de teste
  const ITEM_NAME = "Notebook Gamer";
  const STARTING_PRICE = ethers.utils.parseEther("1.0"); // Converte 1.0 ETH para Wei (10^18)
  const DURATION_MINUTES = 10;

  // Hook executado ANTES de cada teste (`it`), garantindo um ambiente limpo e isolado para cada caso
  beforeEach(async function () {
    // 1. Obtém 5 carteiras de teste distintas da rede local
    [owner, seller, bidder1, bidder2, stranger] = await ethers.getSigners();

    // 2. Faz o deploy do contrato fábrica (AuctionFactory) usando a conta `owner`
    AuctionFactory = await ethers.getContractFactory("AuctionFactory");
    auctionFactory = await AuctionFactory.deploy();
    await auctionFactory.deployed();

    // 3. Chama `createAuction` conectado como `seller` para instanciar um novo contrato `Auction`
    const tx = await auctionFactory
      .connect(seller)
      .createAuction(ITEM_NAME, STARTING_PRICE, DURATION_MINUTES);
    // Aguarda a mineração da transação para acessar os logs e eventos emitidos
    const receipt = await tx.wait();

    // 4. Localiza o evento `AuctionCreated` emitido pela Factory e extrai o endereço do novo contrato `Auction`
    const event = receipt.events.find((e) => e.event === "AuctionCreated");
    const auctionAddress = event.args.find(
      (arg) => typeof arg === "string" && ethers.utils.isAddress(arg)
    );

    // 5. Conecta a instância do contrato `Auction` ao endereço recém-criado para podermos chamar suas funções
    Auction = await ethers.getContractFactory("Auction");
    auction = Auction.attach(auctionAddress);
  });

  // =========================================================================
  // GRUPO 1: Verifica se o construtor e a função de leitura inicializam os dados corretamente
  // =========================================================================
  describe("Initialization & Details", function () {
    it("Should initialize state variables correctly", async function () {
      // Confirma que a variável `factory` aponta para o endereço do AuctionFactory criador
      expect(await auction.factory()).to.equal(auctionFactory.address);
      // Confirma que o vendedor registrado é o `seller` que chamou `createAuction`
      expect(await auction.seller()).to.equal(seller.address);
      // Confirma o nome do item e o lance mínimo inicial
      expect(await auction.itemName()).to.equal(ITEM_NAME);
      expect(await auction.highestBid()).to.equal(STARTING_PRICE);
      // Antes de qualquer lance, o maior licitante deve ser o endereço zero (0x000...000)
      expect(await auction.highestBidder()).to.equal(ethers.constants.AddressZero);
      // O leilão deve iniciar aberto (`ended == false`)
      expect(await auction.ended()).to.equal(false);
    });

    it("Should return all details via getAuctionDetails()", async function () {
      // Chama a função view que agrega todos os dados para o front-end em uma única requisição RPC
      const details = await auction.getAuctionDetails();
      // Valida cada posição da tupla retornada: (seller, itemName, endTime, highestBidder, highestBid, ended)
      expect(details[0]).to.equal(seller.address);
      expect(details[1]).to.equal(ITEM_NAME);
      expect(details[3]).to.equal(ethers.constants.AddressZero);
      expect(details[4]).to.equal(STARTING_PRICE);
      expect(details[5]).to.equal(false);
    });
  });

  // =========================================================================
  // GRUPO 2: Testa as regras de negócio e segurança da função `bid()`
  // =========================================================================
  describe("Bidding (bid)", function () {
    it("Should accept a valid higher bid and emit SwitchHighestBid", async function () {
      const bidAmount = ethers.utils.parseEther("1.5");

      // Verifica se dar um lance maior que o mínimo emite o evento esperado com os argumentos corretos
      await expect(auction.connect(bidder1).bid({ value: bidAmount }))
        .to.emit(auction, "SwitchHighestBid")
        .withArgs(bidder1.address, bidAmount);

      // Confirma a atualização do líder e do maior valor no estado do contrato
      expect(await auction.highestBidder()).to.equal(bidder1.address);
      expect(await auction.highestBid()).to.equal(bidAmount);
    });

    it("Should refund previous highest bidder automatically when outbid", async function () {
      const firstBid = ethers.utils.parseEther("1.5");
      const secondBid = ethers.utils.parseEther("2.0");

      // Primeiro lance feito por bidder1
      await auction.connect(bidder1).bid({ value: firstBid });

      // Segundo lance feito por bidder2: verifica as variações exatas de saldo em ETH:
      // - bidder1 recebe +1.5 ETH de volta (estorno automático)
      // - bidder2 gasta -2.0 ETH
      // - contrato Auction fica com saldo líquido de +0.5 ETH (2.0 - 1.5)
      await expect(
        auction.connect(bidder2).bid({ value: secondBid })
      ).to.changeEtherBalances(
        [bidder1, bidder2, auction],
        [firstBid, secondBid.mul(-1), secondBid.sub(firstBid)]
      );

      // Confirma que bidder2 agora lidera o leilão
      expect(await auction.highestBidder()).to.equal(bidder2.address);
      expect(await auction.highestBid()).to.equal(secondBid);
    });

    it("Should reject bids equal to or lower than current highestBid", async function () {
      // Tenta dar um lance exatamente igual ao preço inicial (deve reverter pelo modifier `higherBid`)
      await expect(
        auction.connect(bidder1).bid({ value: STARTING_PRICE })
      ).to.be.revertedWith("Somente aceitos lances maiores que o atual.");

      // Tenta dar um lance menor que o preço inicial (também deve reverter)
      await expect(
        auction.connect(bidder1).bid({ value: ethers.utils.parseEther("0.5") })
      ).to.be.revertedWith("Somente aceitos lances maiores que o atual.");
    });

    it("Should reject bids from the seller", async function () {
      // Impede que o próprio vendedor infle artificialmente o preço do seu item
      await expect(
        auction.connect(seller).bid({ value: ethers.utils.parseEther("2.0") })
      ).to.be.revertedWith(
        "Quem vende um produto se torna incapaz dar lances no mesmo."
      );
    });

    it("Should reject bids after endTime has passed", async function () {
      // Avança o tempo da blockchain em 10 minutos + 1 segundo para expirar o prazo do leilão
      await time.increase(DURATION_MINUTES * 60 + 1);

      // Qualquer tentativa de lance após `endTime` deve ser bloqueada pelo modifier `onlyBeforeEnd`
      await expect(
        auction.connect(bidder1).bid({ value: ethers.utils.parseEther("2.0") })
      ).to.be.revertedWith(
        "Somente aceitos lances antes do horario de encerramento do leilao."
      );
    });
  });

  // =========================================================================
  // GRUPO 3: Testa o encerramento do leilão e repasse de fundos ao vendedor
  // =========================================================================
  describe("Ending Auction (endAuction)", function () {
    it("Should revert if called directly instead of through AuctionFactory", async function () {
      await time.increase(DURATION_MINUTES * 60 + 1);

      // Tenta chamar `endAuction` diretamente de uma EOA (stranger), violando o modifier `onlyFactory`
      await expect(auction.connect(stranger).endAuction()).to.be.revertedWith(
        "Somente o Action Factory pode estabeler contato."
      );
    });

    it("Should revert if called before endTime", async function () {
      // Tenta encerrar o leilão via Factory enquanto o prazo ainda está ativo (viola `onlyAfterEnd`)
      await expect(
        auctionFactory.resolveAuction(auction.address)
      ).to.be.revertedWith(
        "Somente permitido  encerrar o leilao apos o horario de encerramento dele."
      );
    });

    it("Should transfer highestBid to seller and emit AuctionEnded", async function () {
      const winningBid = ethers.utils.parseEther("2.5");
      // Registra um lance vencedor
      await auction.connect(bidder1).bid({ value: winningBid });

      // Avança o relógio para após o término do leilão
      await time.increase(DURATION_MINUTES * 60 + 1);

      // Encerra via Factory: verifica emissão de `AuctionEnded` e transferência dos 2.5 ETH do contrato para o seller
      await expect(auctionFactory.resolveAuction(auction.address))
        .to.emit(auction, "AuctionEnded")
        .withArgs(bidder1.address, winningBid)
        .and.to.changeEtherBalances(
          [seller, auction],
          [winningBid, winningBid.mul(-1)]
        );

      // Confirma que a flag `ended` foi marcada como verdadeira
      expect(await auction.ended()).to.equal(true);
    });

    it("Should end cleanly with zero transfer if no bids were placed", async function () {
      // Avança o relógio sem que nenhum lance tenha sido dado
      await time.increase(DURATION_MINUTES * 60 + 1);

      // O encerramento deve ocorrer sem erro, emitindo `AddressZero` como vencedor
      await expect(auctionFactory.resolveAuction(auction.address))
        .to.emit(auction, "AuctionEnded")
        .withArgs(ethers.constants.AddressZero, STARTING_PRICE);

      expect(await auction.ended()).to.equal(true);
    });

    it("Should revert if endAuction is called more than once", async function () {
      await time.increase(DURATION_MINUTES * 60 + 1);

      // Primeiro encerramento válido
      await auctionFactory.resolveAuction(auction.address);

      // Segunda tentativa deve falhar no `require(!ended)`, impedindo execução duplicada
      await expect(auctionFactory.resolveAuction(auction.address)).to.be
        .reverted;
    });
  });

  // =========================================================================
  // GRUPO 4: Testa o mecanismo de saque manual de emergência (Pull over Push)
  // =========================================================================
  describe("Withdraw (pendingReturns)", function () {
    it("Should revert if caller has no pending returns", async function () {
      // Garante que contas sem saldo retido em `pendingReturns` não consigam executar saque
      await expect(auction.connect(bidder1).withdraw()).to.be.revertedWith(
        "Nao ha saldo pendente para saque."
      );
    });
  });
});