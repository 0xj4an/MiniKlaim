// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721Upgradeable} from "@openzeppelin/contracts-upgradeable/token/ERC721/ERC721Upgradeable.sol";
import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {EIP712Upgradeable} from "@openzeppelin/contracts-upgradeable/utils/cryptography/EIP712Upgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @title MiniKlaimHexes
/// @notice Records every captured H3 hex (resolution 12). A hex can also exist as an
///         ERC-721 token whose id equals the H3 cell index. Players cannot transfer
///         tokens directly; the contract moves a token only when the hex's current
///         owner turns it into a token (v4).
/// @dev Since v2, captures are recorded rather than minted. Minting cost about 28k gas
///      per hex, so a run over ~700 hexes could not fit one player transaction, and
///      MiniPay allows one approval per finished run. A recorded capture costs about
///      3k gas: the run is emitted once in `HexesRecorded` and only counters change.
///      Players turn their recorded hexes into tokens later, when they choose, with
///      `mintTokens`. The app database stays the canonical ownership list; events
///      reproduce it.
/// @dev Since v4, recording never moves a token either. A token can sit with an earlier
///      owner of its hex until the current owner mints: that mint moves the token from
///      the earlier holder, and whoever mints pays for it. Before v4 the relayer paid
///      every such move at record time (about 11k gas each, ~8k moves in 14 days).
/// @dev UUPS-upgradeable (deployed behind an ERC1967 proxy; upgrades gated by DEFAULT_ADMIN_ROLE).
///      Two capture paths exist:
///      - `capture` / `captureBatch`: called by the backend relayer (CAPTURER_ROLE). Used as a
///        sponsored fallback when the player cannot pay gas (no balance / unsupported wallet).
///      - `claimRun`: called by the *player* from their own wallet, gated by an EIP-712 voucher
///        signed by a CAPTURER_ROLE key. This makes the player the on-chain `msg.sender`, so each
///        player counts as a unique active wallet, while the backend stays the anti-cheat authority.
contract MiniKlaimHexes is
    Initializable,
    ERC721Upgradeable,
    AccessControlUpgradeable,
    EIP712Upgradeable,
    UUPSUpgradeable
{
    bytes32 public constant CAPTURER_ROLE = keccak256("CAPTURER_ROLE");

    /// @dev keccak256("ClaimRun(address player,uint256[] h3Ids,uint256 nonce)")
    bytes32 private constant CLAIM_RUN_TYPEHASH =
        keccak256("ClaimRun(address player,uint256[] h3Ids,uint256 nonce)");

    /// @dev keccak256("MintTokens(address player,uint256[] h3Ids,uint256 nonce,uint256 deadline)")
    bytes32 private constant MINT_TOKENS_TYPEHASH = keccak256(
        "MintTokens(address player,uint256[] h3Ids,uint256 nonce,uint256 deadline)"
    );
    /// @dev v4 voucher: `holders[i]` is who holds the token of `h3Ids[i]` when the
    ///      backend signs (address(0) for none). A hex whose holder changed since then
    ///      is skipped, so a voucher can never take a token minted or moved after it
    ///      was signed.
    bytes32 public constant MINT_TOKENS_V4_TYPEHASH = keccak256(
        "MintTokensV4(address player,uint256[] h3Ids,address[] holders,uint256 nonce,uint256 deadline)"
    );

    string private _baseUri;

    // --- Reportable on-chain metrics -------------------------------------------------
    /// @notice Total hexes ever captured (first mint + every recapture).
    uint256 public totalCaptures;
    /// @notice Number of player-submitted `claimRun` transactions.
    uint256 public totalClaimRuns;
    /// @notice Distinct players that have ever captured at least one hex.
    uint256 public uniquePlayers;
    /// @notice Per-player lifetime capture count.
    mapping(address => uint256) public capturesByPlayer;
    mapping(address => bool) private _seenPlayer;

    /// @dev Each voucher nonce can be redeemed once.
    mapping(uint256 => bool) public usedNonces;

    /// @notice Hexes turned into tokens through `mintTokens` (v2).
    uint256 public totalTokensMinted;

    /// @dev Storage gap for safe future upgrades (append new state above, shrink the gap).
    uint256[44] private __gap;

    /// @dev Emitted when a brand new hex is claimed for the first time.
    event HexClaimed(address indexed player, uint256 indexed h3Id);
    /// @dev Emitted when an existing hex is recaptured from another player.
    event HexRecaptured(address indexed from, address indexed to, uint256 indexed h3Id);
    /// @dev Emitted once per successful player-submitted run claim.
    event RunClaimed(address indexed player, uint256 indexed nonce, uint256 count);
    /// @dev Emitted once per recorded batch (v2). `h3Ids` are every hex captured by
    ///      `player` in this call, tokens or not. Since v4 no token moves here; a token
    ///      moves later, in a mint, and then emits `HexRecaptured` and a Transfer.
    event HexesRecorded(address indexed player, uint256[] h3Ids);
    /// @dev Emitted when a player turns recorded hexes into tokens (v2). `count` is new
    ///      tokens only; tokens moved from an earlier holder are in `TokensMoved` (v4).
    event TokensMinted(address indexed player, uint256 indexed nonce, uint256 count);
    /// @dev Emitted when a mint moved existing tokens from earlier holders (v4).
    event TokensMoved(address indexed player, uint256 indexed nonce, uint256 count);

    error TransfersDisabled();
    error NonceAlreadyUsed();
    error InvalidVoucher();
    error VoucherExpired();
    error LengthMismatch();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(address admin, string memory baseUri) external initializer {
        __ERC721_init("MiniKlaim Hexes", "MKHEX");
        __AccessControl_init();
        __EIP712_init("MiniKlaimHexes", "1");
        __UUPSUpgradeable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(CAPTURER_ROLE, admin);
        _baseUri = baseUri;
    }

    /// @notice Record a single hex for `player`. Never moves a token (v4).
    function capture(address player, uint256 h3Id) external onlyRole(CAPTURER_ROLE) {
        _notePlayer(player);
        totalCaptures++;
        capturesByPlayer[player]++;
        uint256[] memory one = new uint256[](1);
        one[0] = h3Id;
        emit HexesRecorded(player, one);
    }

    /// @notice Record many hexes for `player` in one tx. Used at run-finish, both by the
    ///         relayer and by MiniKlaimClaimRouter (which passes the player). Since v2 it
    ///         records instead of minting; the router needs no change.
    function captureBatch(address player, uint256[] calldata h3Ids)
        external
        onlyRole(CAPTURER_ROLE)
    {
        _recordBatch(player, h3Ids);
    }

    /// @notice Player-submitted claim. The caller captures `h3Ids` to themselves, but only if
    ///         `sig` is a valid EIP-712 voucher signed by a CAPTURER_ROLE key authorizing exactly
    ///         this `(player, h3Ids, nonce)`. The backend issues the voucher after validating the
    ///         run, so the player cannot claim hexes they did not earn.
    /// @param h3Ids The hexes the backend authorized for this run.
    /// @param nonce A unique, single-use voucher nonce issued by the backend.
    /// @param sig   The backend's EIP-712 signature over (msg.sender, h3Ids, nonce).
    function claimRun(uint256[] calldata h3Ids, uint256 nonce, bytes calldata sig) external {
        if (usedNonces[nonce]) revert NonceAlreadyUsed();
        usedNonces[nonce] = true;

        bytes32 structHash = keccak256(
            abi.encode(CLAIM_RUN_TYPEHASH, msg.sender, keccak256(abi.encodePacked(h3Ids)), nonce)
        );
        address signer = ECDSA.recover(_hashTypedDataV4(structHash), sig);
        if (!hasRole(CAPTURER_ROLE, signer)) revert InvalidVoucher();

        totalClaimRuns++;
        _recordBatch(msg.sender, h3Ids);
        emit RunClaimed(msg.sender, nonce, h3Ids.length);
    }

    /// @notice v2 mint, kept so vouchers signed before the v4 upgrade still work: turn
    ///         recorded hexes into tokens owned by the caller, paid by the caller.
    ///         Gated by an EIP-712 voucher from a CAPTURER_ROLE key, which the backend
    ///         issues only for hexes the caller owns right now. Hexes that already exist
    ///         as tokens are skipped, so this one never moves a token (the v4 overload
    ///         does). Capture counters do not change: these hexes were counted when
    ///         recorded.
    /// @param deadline Unix time after which the voucher is void. Keeps the window in
    ///        which someone else could recapture a hex before this mint lands short.
    function mintTokens(
        uint256[] calldata h3Ids,
        uint256 nonce,
        uint256 deadline,
        bytes calldata sig
    ) external {
        if (block.timestamp > deadline) revert VoucherExpired();
        if (usedNonces[nonce]) revert NonceAlreadyUsed();
        usedNonces[nonce] = true;

        bytes32 structHash = keccak256(
            abi.encode(
                MINT_TOKENS_TYPEHASH,
                msg.sender,
                keccak256(abi.encodePacked(h3Ids)),
                nonce,
                deadline
            )
        );
        address signer = ECDSA.recover(_hashTypedDataV4(structHash), sig);
        if (!hasRole(CAPTURER_ROLE, signer)) revert InvalidVoucher();

        uint256 minted;
        for (uint256 i = 0; i < h3Ids.length; i++) {
            if (_ownerOf(h3Ids[i]) == address(0)) {
                _mint(msg.sender, h3Ids[i]);
                unchecked {
                    minted++;
                }
            }
        }
        totalTokensMinted += minted;
        emit TokensMinted(msg.sender, nonce, minted);
    }

    /// @notice v2 relayer-paid twin of `mintTokens`: turn `player`'s recorded hexes into
    ///         tokens owned by `player`, with the relayer paying the gas. For players who
    ///         cannot pay the fee themselves; the backend limits how many a day. Hexes that
    ///         already exist as tokens are skipped, so this one never moves a token (the
    ///         v4 overload does; before v4 `captureBatch` gave CAPTURER_ROLE the same
    ///         power). Capture counters do not change.
    function mintTokensFor(address player, uint256[] calldata h3Ids)
        external
        onlyRole(CAPTURER_ROLE)
    {
        uint256 minted;
        for (uint256 i = 0; i < h3Ids.length; i++) {
            if (_ownerOf(h3Ids[i]) == address(0)) {
                _mint(player, h3Ids[i]);
                unchecked {
                    minted++;
                }
            }
        }
        totalTokensMinted += minted;
        emit TokensMinted(player, 0, minted);
    }

    /// @notice v4 `mintTokens`: turn the caller's hexes into tokens, paid by the caller.
    ///         A hex with no token is minted. A hex whose token sits with an earlier
    ///         owner has that token moved to the caller. The voucher names, per hex,
    ///         the holder the backend saw (`holders[i]`, address(0) for no token); a hex
    ///         whose holder changed since is skipped, as is one the caller already holds.
    ///         The backend signs only hexes the caller owns in the game right now.
    function mintTokens(
        uint256[] calldata h3Ids,
        address[] calldata holders,
        uint256 nonce,
        uint256 deadline,
        bytes calldata sig
    ) external {
        if (h3Ids.length != holders.length) revert LengthMismatch();
        if (block.timestamp > deadline) revert VoucherExpired();
        if (usedNonces[nonce]) revert NonceAlreadyUsed();
        usedNonces[nonce] = true;

        bytes32 structHash = keccak256(
            abi.encode(
                MINT_TOKENS_V4_TYPEHASH,
                msg.sender,
                keccak256(abi.encodePacked(h3Ids)),
                keccak256(abi.encodePacked(holders)),
                nonce,
                deadline
            )
        );
        address signer = ECDSA.recover(_hashTypedDataV4(structHash), sig);
        if (!hasRole(CAPTURER_ROLE, signer)) revert InvalidVoucher();

        (uint256 minted, uint256 moved) = _mintOrMove(msg.sender, h3Ids, holders);
        emit TokensMinted(msg.sender, nonce, minted);
        if (moved > 0) emit TokensMoved(msg.sender, nonce, moved);
    }

    /// @notice v4 relayer-paid twin of `mintTokens(h3Ids, holders, ...)`, for players who
    ///         cannot pay. Same per-hex holder check. The backend calls it right after
    ///         reading the holders, for hexes `player` owns in the game.
    function mintTokensFor(
        address player,
        uint256[] calldata h3Ids,
        address[] calldata holders
    ) external onlyRole(CAPTURER_ROLE) {
        if (h3Ids.length != holders.length) revert LengthMismatch();
        (uint256 minted, uint256 moved) = _mintOrMove(player, h3Ids, holders);
        emit TokensMinted(player, 0, minted);
        if (moved > 0) emit TokensMoved(player, 0, moved);
    }

    /// @dev Mint or move each hex's token to `to`, only where the holder is still the
    ///      one the backend saw. Capture counters do not change: the hexes were counted
    ///      when recorded.
    function _mintOrMove(address to, uint256[] calldata h3Ids, address[] calldata holders)
        private
        returns (uint256 minted, uint256 moved)
    {
        for (uint256 i = 0; i < h3Ids.length; i++) {
            uint256 id = h3Ids[i];
            address current = _ownerOf(id);
            if (current != holders[i] || current == to) continue;
            if (current == address(0)) {
                _mint(to, id);
                unchecked {
                    minted++;
                }
            } else {
                // Internal move: `_update` lets it through (auth == 0). No receiver
                // callback, as with `_mint`, so a wallet without one cannot block it.
                _transfer(current, to, id);
                emit HexRecaptured(current, to, id);
                unchecked {
                    moved++;
                }
            }
        }
        totalTokensMinted += minted;
    }

    /// @notice One-time migration helper: re-mint existing ownership into this contract from a
    ///         trusted off-chain source (the app DB, which is the canonical ownership list).
    ///         Admin-only. `players[i]` becomes the owner of `h3Ids[i]`.
    function adminImport(address[] calldata players, uint256[] calldata h3Ids)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        require(players.length == h3Ids.length, "length mismatch");
        for (uint256 i = 0; i < h3Ids.length; i++) {
            _capture(players[i], h3Ids[i]);
        }
    }

    /// @dev Capture path (v2, v4). Costs no storage per hex: the hexes are counted and
    ///      listed in one event, and no token moves (v4). The backend never sends a hex
    ///      the player already owns (it skips those at claim time), so every id counts
    ///      as a capture. Token holders are not a guide here: since v4 a token can sit
    ///      with an earlier owner, who may be the one taking the hex back.
    function _recordBatch(address player, uint256[] calldata h3Ids) internal {
        _notePlayer(player);
        totalCaptures += h3Ids.length;
        capturesByPlayer[player] += h3Ids.length;
        emit HexesRecorded(player, h3Ids);
    }

    function _notePlayer(address player) private {
        if (!_seenPlayer[player]) {
            _seenPlayer[player] = true;
            uniquePlayers++;
        }
    }

    /// @dev v1 path, kept for `adminImport` only: mints a token, or moves an existing one.
    function _capture(address player, uint256 h3Id) internal {
        _notePlayer(player);
        address current = _ownerOf(h3Id);
        if (current == address(0)) {
            _mint(player, h3Id);
            totalCaptures++;
            capturesByPlayer[player]++;
            emit HexClaimed(player, h3Id);
        } else if (current != player) {
            // Use the internal transfer so the role check above is enough. We do not
            // require the previous owner to approve.
            _safeTransfer(current, player, h3Id, "");
            totalCaptures++;
            capturesByPlayer[player]++;
            emit HexRecaptured(current, player, h3Id);
        }
        // If `current == player`, no-op: they already own it.
    }

    /// @notice Block all player-initiated transfers. Only the contract's own internal moves
    ///         (a mint by the hex's owner, v4; `adminImport`) are allowed.
    function _update(address to, uint256 tokenId, address auth)
        internal
        override
        returns (address)
    {
        address from = _ownerOf(tokenId);
        // Allow:
        //   - mint (from == 0)
        //   - moves triggered by `_capture` (auth == address(0), no msg.sender check)
        // Block:
        //   - any transfer that came through approve/transferFrom from a regular EOA
        if (from != address(0) && auth != address(0)) {
            revert TransfersDisabled();
        }
        return super._update(to, tokenId, auth);
    }

    /// @notice Per-token URI. Returns `<baseUri>/<h3Id>`. The backend resolves that to a
    ///         JSON with name + image + lat/lng.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return string.concat(_baseUri, Strings.toString(tokenId));
    }

    function setBaseURI(string calldata newBase) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _baseUri = newBase;
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721Upgradeable, AccessControlUpgradeable)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }

    function _authorizeUpgrade(address newImplementation)
        internal
        override
        onlyRole(DEFAULT_ADMIN_ROLE)
    {}
}
