// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract Auction {
    // ==========================================
    // VARIÁVEIS DE ESTADO
    // ==========================================

    // Endereço do contrato Factory que instanciou este leilão (para controle de acesso)
    address public factory;

    // Endereço pagável (address payable) do vendedor que receberá o valor final
    address public seller;
    
    // String pública com o nome/descrição do item leiloado
    string public itemName;

    // Timestamp (uint256) que marca o encerramento do leilão
    uint256 public endTime;

    // Endereço do licitante vencedor atual (highestBidder)
    address public highestBidder;

    // Valor do maior lance atual (highestBid) - inicializado com o preço mínimo
    uint256 public highestBid;

    // Flag booleana (ended) para garantir que o encerramento ocorra apenas uma vez
    bool public ended;


    // ==========================================
    // EVENTOS (Requisito 3)
    // ==========================================

    // Evento emitido sempre que um novo lance válido supera o atual
    // Deve conter: endereço do novo licitante líder e o valor do lance
    event switchHighestBid(address indexed highestBidder, uint indexed highestBid);

    // Evento emitido quando o leilão é finalizado
    // Deve conter: endereço do vencedor final e o valor arrematado
    event auctionEnded(address indexed highestBidder, uint indexed highestBid);
    // ==========================================
    // MODIFIERS (Requisito 2)
    // ==========================================

    // Modifier para restringir chamadas apenas ao contrato Factory criador
    // Ex: modifier onlyFactory() -> require(msg.sender == factory, "...")
    modifier onlyFactory(){
        require(msg.sender == factory, "Somente o Action Factory pode estabeler contato.");
        _;
    }
    // Modifier para permitir lances apenas enquanto o tempo não expirou
    // Ex: modifier onlyBeforeEnd() -> require(block.timestamp < endTime, "...")
    modifier onlyBeforeEnd(){
        require(block.timestamp < endTime, "Somente aceitos lances antes do horario de encerramento do leilao.");
        _;
    }
    // Modifier para permitir ações (como encerrar) apenas após o término do prazo
    // Ex: modifier onlyAfterEnd() -> require(block.timestamp >= endTime, "...")
    modifier onlyAfterEnd(){
        require(block.timestamp >= endTime, "Somente permitido  encerrar o leilao apos o horario de encerramento dele.");
        _;
    }

    // Modifier para validar se o valor enviado supera o lance atual
    // Ex: modifier higherBid() -> require(msg.value > highestBid, "...")

    modifier higherBid(){
        require(msg.value > highestBid, "Somente aceitos lances maiores que o atual.");
        _;
    }

    // ==========================================
    // FUNÇÕES PRINCIPAIS
    // ==========================================

    /**
     * @dev Construtor chamado pelo AuctionFactory no momento do deploy
     * Passos esperados na implementação:
     * 1. Armazenar msg.sender na variável 'factory'
     * 2. Definir 'seller', 'itemName' e inicializar 'highestBid' com '_startingPrice'
     * 3. Calcular e armazenar 'endTime' (block.timestamp + (_durationInMinutes * 1 minutes))
     */
    constructor(address payable _seller, string memory _itemName, uint256 _startingPrice, uint256 _durationInMinutes){
        highestBid = _startingPrice;
        factory = msg.sender;
        seller = _seller;
        itemName = _itemName;
        endTime = (block.timestamp + (_durationInMinutes * 1 minutes)); 
    }

    /**
     * @dev Recebe novos lances e gerencia a custódia/estorno automático
     * Passos esperados na implementação:
     * 1. Aplicar modifiers onlyBeforeEnd e higherBid
     * 2. Impedir que o próprio vendedor dê lances no seu item (require msg.sender != seller)
     * 3. Se já existir um highestBidder anterior (endereço != address(0)), devolver o valor do highestBid anterior para ele
     * 4. Atualizar highestBidder com msg.sender e highestBid com msg.value
     * 5. Emitir o evento HighestBidIncreased
     */
     function bid(address seller) external payable onlyBeforeEnd higherBid{
        require(msg.sender!= seller, "Quem vende um produto se torna incapaz dar lances no mesmo.");

        address previousHighestBidder = highestBidder;
        uint256 previousHighestBid = highestBid;
        if(highestBidder != address(0)){
            (bool success, ) = payable( previousHighestBidder).call{value: previousHighestBid}("");
             require(success, "Falha ao transferir fundos para o antigo highest bidder");
        }
        highestBidder = msg.sender;
        highestBid = msg.value;
        emit switchHighestBid(msg.sender, msg.value);
     }

    /**
     * @dev Finaliza o leilão e transfere os fundos ao vendedor (chamada pelo Factory)
     * Passos esperados na implementação:
     * 1. Aplicar modifiers onlyFactory e onlyAfterEnd
     * 2. Verificar se o leilão ainda não foi encerrado (require !ended)
     * 3. Marcar ended = true (antes de transferir fundos para evitar reentrância)
     * 4. Se houve algum lance vencedor (highestBidder != address(0)), transferir o highestBid para o seller
     * 5. Emitir o evento AuctionEnded
     */
    function endAuction() external onlyFactory onlyAfterEnd(){
        require(!ended);
        ended = true;
        if(highestBidder != address(0)){
            (bool success, ) = payable(seller).call{value: highestBid}("");
            require(success, "Falha ao transferir fundos para o seller");
        }
        emit auctionEnded(highestBidder, highestBid);
    }

    /**
     * @dev Função de leitura (view) para facilitar a consulta de todos os dados do leilão pelo Front-end de uma só vez
     * Passos esperados na implementação:
     * 1. Retornar seller, itemName, endTime, highestBidder, highestBid e ended
     */
    function getAuctionDetails() external view returns(address, string memory, uint256, address,uint256,bool){
        return (seller, itemName, endTime, highestBidder, highestBid, ended);}
}