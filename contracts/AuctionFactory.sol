// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./Auction.sol";
import "hardhat/console.sol";

contract AuctionFactory {
    // ==========================================
    // VARIÁVEIS DE ESTADO
    // ==========================================

    // Array público para armazenar os endereços de todos os contratos de leilão criados
    address[] public auctions;

    // Mapping (address => bool) para validar rapidamente se um endereço foi criado por este Factory
    mapping(address => bool) public createdByFactory;

    address public owner;

    // ==========================================
    // EVENTOS (Requisito 3)
    // ==========================================

    // Evento emitido sempre que um novo leilão é criado
    // Deve conter: endereço do contrato criado, nome do item e endereço do vendedor
    event AuctionCreated(address indexed auction, string item, address indexed seller);

    // ==========================================
    // MODIFIERS (Requisito 2)
    // ==========================================

    // Modifier para verificar se o endereço passado pertence a um leilão válido criado por este Factory
    modifier validAuction(address _auctionAddress) {
        require(createdByFactory[_auctionAddress], "Esse leilao nao foi criado por este Factory");
        _;
    }

    // ==========================================
    // FUNÇÕES PRINCIPAIS
    // ==========================================

    // Construtor
    constructor(){
        owner = msg.sender;
    }

    /**
     * @dev Cria uma nova instância do contrato filho (Auction) - Requisito 4
     * Passos:
     * 1. Validar parâmetros de entrada (ex: duração maior que 0, preço inicial válido)
     * 2. Fazer o deploy do novo contrato filho (new Auction(...)) passando msg.sender como vendedor
     * 3. Salvar o endereço do novo contrato no array de leilões e no mapping de validação
     * 4. Emitir o evento AuctionCreated
     */
    function createAuction(string memory _itemName, uint256 _startingPrice, uint256 _durationInMinutes) external{
        require(_durationInMinutes>0, "A duracao deve ser maior que 0");
        require(_startingPrice>0, "O preco inicial deve ser maior que 0");

        Auction newAuction = new Auction(payable(msg.sender), _itemName, _startingPrice, _durationInMinutes);
        address newAuctionAddress = address(newAuction);

        auctions.push(newAuctionAddress);
        createdByFactory[newAuctionAddress] = true;

        emit AuctionCreated(newAuctionAddress, _itemName, msg.sender);
    }

    /**
     * @dev Interage com um contrato filho para encerrar o leilão - Requisito 4 (Interação Factory -> Filho)
     * Passos esperados na implementação:
     * 1. Aplicar o modifier validAuction(_auctionAddress)
     * 2. Instanciar a referência do contrato filho a partir do endereço
     * 3. Chamar a função endAuction() no contrato filho
     */
    function resolveAuction(address _auctionAddress) external validAuction(_auctionAddress){
        require(Auction(_auctionAddress).seller() == msg.sender, "Apenas o criador do leilao pode encerra-lo.");
        Auction(_auctionAddress).endAuction();
    }

    /**
     * @dev Retorna a lista completa de endereços de leilões criados (para consulta do Front-end)
     * Passos esperados na implementação:
     * 1. Retornar o array de endereços armazenado no estado
     */
    function getDeployedAuctions() external view returns (address[] memory){
        return auctions;
    }
}