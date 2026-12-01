/* ============================================================================
 * abi.js — descrição das funções e eventos dos contratos.
 *
 * A ABI (Application Binary Interface) diz ao ethers.js COMO conversar com um
 * contrato: quais funções existem, quais parâmetros recebem e o que devolvem.
 *
 * Em vez de colar o JSON gigante gerado pelo Hardhat (artifacts/*.json), usamos
 * o formato "human-readable" do ethers v5: uma string por item. As assinaturas
 * abaixo foram extraídas de Auction.json e AuctionFactory.json.
 * ========================================================================== */

// -------------------------- AuctionFactory (pai) ---------------------------
window.FACTORY_ABI = [
  // Evento emitido em createAuction. "indexed" permite filtrar por esse campo nos logs.
  "event AuctionCreated(address indexed auction, string item, address indexed seller)",

  // Cria um novo contrato Auction. O preço vai em wei; a duração em minutos.
  "function createAuction(string _itemName, uint256 _startingPrice, uint256 _durationInMinutes)",

  // A Factory chama endAuction() no filho (o filho só aceita chamadas da Factory: onlyFactory).
  "function resolveAuction(address _auctionAddress)",

  // Lista com o endereço de todos os leilões criados.
  "function getDeployedAuctions() view returns (address[])",

  "function createdByFactory(address) view returns (bool)",
  "function owner() view returns (address)",
];

// ----------------------------- Auction (filho) -----------------------------
window.AUCTION_ABI = [
  // Emitido quando um novo lance passa a ser o maior.
  "event SwitchHighestBid(address indexed highestBidder, uint256 indexed highestBid)",
  // Emitido quando o leilão é encerrado (highestBidder = 0x0 se ninguém deu lance).
  "event AuctionEnded(address indexed highestBidder, uint256 indexed highestBid)",

  // "payable" = a chamada leva ETH junto (o valor do lance vai em { value }).
  "function bid() payable",
  // Saque manual de valores retidos em pendingReturns (padrão pull-over-push).
  "function withdraw()",

  // Todos os dados do leilão numa única chamada RPC:
  // (seller, itemName, endTime, highestBidder, highestBid, ended)
  "function getAuctionDetails() view returns (address, string, uint256, address, uint256, bool)",

  "function pendingReturns(address) view returns (uint256)",
];
