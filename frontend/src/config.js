/* ============================================================================
 * config.js — ÚNICO arquivo que você precisa editar depois do deploy.
 *
 * Tudo que muda de um ambiente para outro (endereço do contrato, rede, RPC)
 * fica aqui, para que o app.js não precise ser tocado.
 * ========================================================================== */
window.CONFIG = {
  // Endereço do contrato AuctionFactory depois do deploy na Sepolia.
  // Pegue-o na saída do seu script de deploy do Hardhat (ex.: "AuctionFactory deployed to: 0x...").
  // Os contratos Auction (filhos) NÃO entram aqui: o front-end os descobre
  // sozinho chamando getDeployedAuctions() na Factory.
  FACTORY_ADDRESS: "0x0000000000000000000000000000000000000000",

  // Sepolia: chainId 11155111 (decimal) = 0xaa36a7 (hexadecimal).
  // A MetaMask usa a versão hexadecimal nos pedidos de troca de rede.
  CHAIN_ID: 11155111,
  CHAIN_ID_HEX: "0xaa36a7",
  CHAIN_NAME: "Sepolia",

  // RPC público usado para LER dados e ESCUTAR eventos mesmo sem carteira conectada.
  // Se o limite de requisições estourar, troque por uma URL sua da Alchemy/Infura:
  //   https://eth-sepolia.g.alchemy.com/v2/SUA_CHAVE
  // (atenção: a chave ficará visível no navegador; use uma chave só para testes).
  RPC_URL: "https://ethereum-sepolia-rpc.publicnode.com",

  // Explorador de blocos, usado para montar links de transações e contratos.
  EXPLORER: "https://sepolia.etherscan.io",
};
