// Módulo nativo do Node.js para manipular caminhos de diretórios de forma independente de sistema operacional
const path = require("path");

async function main() {
  // Alerta caso o script seja executado sem a flag `--network`, pois a rede padrão `hardhat`
  // é efêmera e apaga o contrato logo após o término do script
  if (network.name === "hardhat") {
    console.warn(
      "You are trying to deploy a contract to the Hardhat Network, which " +
        "gets automatically created and destroyed every time. Use the Hardhat " +
        "option '--network localhost' or '--network sepolia'"
    );
  }

  // Obtém a primeira conta configurada no `hardhat.config.js` (via PRIVATE_KEY no .env) para pagar o gás do deploy
  const [deployer] = await ethers.getSigners();
  console.log(
    "Deploying the contracts with the account:",
    await deployer.getAddress()
  );

  // Exibe o saldo atual em Wei da conta para confirmar se há SepoliaETH suficiente para a transação
  console.log("Account balance:", (await deployer.getBalance()).toString());

  // 1. Deploy do contrato principal (AuctionFactory)
  // Apenas o Factory precisa de deploy manual; os contratos `Auction` serão criados dinamicamente por ele
  const AuctionFactory = await ethers.getContractFactory("AuctionFactory");
  const auctionFactory = await AuctionFactory.deploy();
  // Aguarda a confirmação (mineração) do deploy na blockchain antes de prosseguir
  await auctionFactory.deployed();

  console.log("AuctionFactory address:", auctionFactory.address);

  // 2. Salva o endereço do Factory e as ABIs (Factory + Auction) na pasta do front-end
  saveFrontendFiles(auctionFactory);
}

function updateFrontendConfig(address) {
  const fs = require("fs");
  const configPath = path.join(__dirname, "..", "frontend", "src", "config.js");
  const content = fs.readFileSync(configPath, "utf8");

  // Troca só o valor entre aspas na linha FACTORY_ADDRESS: "0x..."
  const regex = /(FACTORY_ADDRESS:\s*")[^"]*(")/;
  if (!regex.test(content)) {
    console.warn("Não encontrei FACTORY_ADDRESS em config.js; atualize manualmente.");
    return;
  }

  fs.writeFileSync(configPath, content.replace(regex, `$1${address}$2`));
  console.log("config.js atualizado com FACTORY_ADDRESS =", address);
}

function saveFrontendFiles(auctionFactory) {
  const fs = require("fs");
  // Define o diretório de destino onde o front-end lerá os metadados dos contratos
  const contractsDir = path.join(__dirname, "..", "frontend", "src", "contracts");

  // Cria a estrutura de pastas caso ainda não exista
  if (!fs.existsSync(contractsDir)) {
    fs.mkdirSync(contractsDir, { recursive: true });
  }

  // Salva o endereço on-chain do AuctionFactory implantado em JSON
  fs.writeFileSync(
    path.join(contractsDir, "contract-address.json"),
    JSON.stringify({ AuctionFactory: auctionFactory.address }, undefined, 2)
  );

  // Atualiza automaticamente o FACTORY_ADDRESS em frontend/src/config.js,
  // que é o arquivo que o front-end realmente lê (ele não lê o JSON acima)
  updateFrontendConfig(auctionFactory.address);

  // Lê o artefato compilado do AuctionFactory (contém ABI + bytecode) e salva para o front-end
  const FactoryArtifact = artifacts.readArtifactSync("AuctionFactory");
  fs.writeFileSync(
    path.join(contractsDir, "AuctionFactory.json"),
    JSON.stringify(FactoryArtifact, null, 2)
  );

  // Salva também o artefato do Auction (contrato filho) para que o front-end consiga
  // instanciar (`new ethers.Contract(auctionAddress, AuctionArtifact.abi, signer)`) e interagir
  // com cada leilão individual criado dinamicamente pelo Factory
  const AuctionArtifact = artifacts.readArtifactSync("Auction");
  fs.writeFileSync(
    path.join(contractsDir, "Auction.json"),
    JSON.stringify(AuctionArtifact, null, 2)
  );
}

// Executa a função principal e encerra o processo com código 0 (sucesso) ou 1 (erro)
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });