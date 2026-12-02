// Importa a biblioteca de asserções Chai (usada para expect(...).to.equal, to.emit, to.be.revertedWith, etc.)
const { expect } = require("chai");
// Importa os helpers de rede do Hardhat:
// - `loadFixture`: salva um snapshot do estado da blockchain para restaurá-lo rapidamente a cada teste
// - `time`: permite manipular o relógio da rede local (block.timestamp)
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

// Bloco principal que agrupa toda a suíte de testes unitários do contrato fábrica (AuctionFactory)
describe("AuctionFactory contract", function () {
  // Constantes padrão reutilizadas na criação dos leilões durante os testes
  const ITEM_NAME = "Notebook Gamer";
  const STARTING_PRICE = ethers.utils.parseEther("1.0"); // Converte 1.0 ETH para Wei (10^18)
  const DURATION_MINUTES = 10;

  // Fixture de deploy: executada uma vez e salva em snapshot na EVM.
  // A cada chamada de `loadFixture(deployFactoryFixture)`, o Hardhat reseta a rede para este ponto exato.
  async function deployFactoryFixture() {
    // Obtém a fábrica de deploy do contrato AuctionFactory e quatro contas de teste da rede local
    const AuctionFactory = await ethers.getContractFactory("AuctionFactory");
    const [owner, seller, bidder, randomAccount] = await ethers.getSigners();

    // Faz o deploy do contrato AuctionFactory (por padrão usando a primeira conta: `owner`)
    const auctionFactory = await AuctionFactory.deploy();
    await auctionFactory.deployed();

    // Retorna as instâncias e carteiras para serem desestruturadas dentro de cada teste (`it`)
    return { AuctionFactory, auctionFactory, owner, seller, bidder, randomAccount };
  }

  // =========================================================================
  // GRUPO 1: Verifica a inicialização correta do contrato após o deploy
  // =========================================================================
  describe("Deployment", function () {
    it("Should set the right owner", async function () {
      const { auctionFactory, owner } = await loadFixture(deployFactoryFixture);

      // Confirma que a variável de estado `owner` foi atribuída a quem realizou o deploy
      expect(await auctionFactory.owner()).to.equal(owner.address);
    });
  });

  // =========================================================================
  // GRUPO 2: Testa a criação de novos contratos filhos (Auction) e validações
  // =========================================================================
  describe("Creating Auctions", function () {
    it("Should create a new Auction, save its address and emit AuctionCreated", async function () {
      const { auctionFactory, seller } = await loadFixture(deployFactoryFixture);

      // Envia a transação de criação de leilão conectada como `seller`
      const tx = await auctionFactory
        .connect(seller)
        .createAuction(ITEM_NAME, STARTING_PRICE, DURATION_MINUTES);

      // Consulta o array público de leilões criados e verifica se há 1 registro
      const deployedAuctions = await auctionFactory.getDeployedAuctions();
      expect(deployedAuctions.length).to.equal(1);

      // Pega o endereço do contrato filho recém-instanciado e verifica se o mapping de controle foi marcado como true
      const newAuctionAddress = deployedAuctions[0];
      expect(await auctionFactory.createdByFactory(newAuctionAddress)).to.be.true;

      // Confirma que a transação emitiu o evento `AuctionCreated` com o endereço do leilão, nome do item e vendedor
      await expect(tx)
        .to.emit(auctionFactory, "AuctionCreated")
        .withArgs(newAuctionAddress, ITEM_NAME, seller.address);
    });

    it("Should fail if duration is 0", async function () {
      const { auctionFactory, seller } = await loadFixture(deployFactoryFixture);

      // Tenta criar um leilão com duração igual a 0 minutos; deve falhar no `require` da Factory
      await expect(
        auctionFactory
          .connect(seller)
          .createAuction(ITEM_NAME, STARTING_PRICE, 0)
      ).to.be.revertedWith("A duracao deve ser maior que 0");
    });

    it("Should fail if starting price is 0", async function () {
      const { auctionFactory, seller } = await loadFixture(deployFactoryFixture);

      // Tenta criar um leilão com preço inicial igual a 0 Wei; deve falhar no `require` da Factory
      await expect(
        auctionFactory
          .connect(seller)
          .createAuction(ITEM_NAME, 0, DURATION_MINUTES)
      ).to.be.revertedWith("O preco inicial deve ser maior que 0");
    });
  });

  // =========================================================================
  // GRUPO 3: Testa a comunicação Factory -> Contrato Filho (`resolveAuction`)
  // =========================================================================
  describe("Factory -> Child Interaction (resolveAuction)", function () {
    it("Should end a valid auction after duration expires", async function () {
      const { auctionFactory, seller } = await loadFixture(deployFactoryFixture);

      // Cria um leilão válido através da Factory
      await auctionFactory
        .connect(seller)
        .createAuction(ITEM_NAME, STARTING_PRICE, DURATION_MINUTES);

      // Recupera o endereço do leilão criado via desestruturação do array retornado
      const [auctionAddress] = await auctionFactory.getDeployedAuctions();

      // Instancia uma referência do contrato filho (`Auction`) apontando para o endereço criado
      const Auction = await ethers.getContractFactory("Auction");
      const auction = Auction.attach(auctionAddress);

      // Avança o relógio da blockchain local em 10 minutos + 1 segundo para ultrapassar o `endTime`
      await time.increase(DURATION_MINUTES * 60 + 1);

      // Aciona o encerramento conectado como seller (criador do leilão) através da Factory
      await expect(auctionFactory.connect(seller).resolveAuction(auctionAddress)).to.not.be.reverted;

      // Verifica diretamente no contrato filho se a flag `ended` foi alterada para true
      expect(await auction.ended()).to.be.true;
    });

    it("Should fail if address was not created by Factory", async function () {
      const { auctionFactory, randomAccount } = await loadFixture(deployFactoryFixture);

      // Tenta passar um endereço arbitrário (não registrado em `createdByFactory`) para `resolveAuction`;
      // deve ser bloqueado pelo modifier `validAuction`
      await expect(
        auctionFactory.resolveAuction(randomAccount.address)
      ).to.be.revertedWith("Esse leilao nao foi criado por este Factory");
    });
  });
});