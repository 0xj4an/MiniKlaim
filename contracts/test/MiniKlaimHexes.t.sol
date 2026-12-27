// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {MiniKlaimHexes} from "../src/MiniKlaimHexes.sol";
import {MiniKlaimHexesV1} from "./legacy/MiniKlaimHexesV1.sol";
import {MiniKlaimHexesV3} from "./legacy/MiniKlaimHexesV3.sol";

contract MiniKlaimHexesTest is Test {
    MiniKlaimHexes hexes;

    address admin = address(0xA11CE);
    address alice = address(0x1111);
    address bob = address(0x2222);

    // Backend voucher signer (holds CAPTURER_ROLE). We need a known private key to sign.
    uint256 constant SIGNER_PK = 0xB0B5;
    address signer;

    bytes32 constant CLAIM_RUN_TYPEHASH =
        keccak256("ClaimRun(address player,uint256[] h3Ids,uint256 nonce)");
    bytes32 constant MINT_TOKENS_TYPEHASH = keccak256(
        "MintTokens(address player,uint256[] h3Ids,uint256 nonce,uint256 deadline)"
    );
    bytes32 constant MINT_TOKENS_V4_TYPEHASH = keccak256(
        "MintTokensV4(address player,uint256[] h3Ids,address[] holders,uint256 nonce,uint256 deadline)"
    );
    address carol = address(0x3333);

    // A made-up H3-resolution-12 cell id.
    uint256 constant HEX_A = 0x8c2a306638783ff;
    uint256 constant HEX_B = 0x8c2a306638781ff;

    function setUp() public {
        MiniKlaimHexes impl = new MiniKlaimHexes();
        bytes memory initData = abi.encodeCall(
            MiniKlaimHexes.initialize, (admin, "https://miniklaim.fun/api/hexes/")
        );
        ERC1967Proxy proxy = new ERC1967Proxy(address(impl), initData);
        hexes = MiniKlaimHexes(address(proxy));

        signer = vm.addr(SIGNER_PK);
        bytes32 capturerRole = hexes.CAPTURER_ROLE();
        vm.prank(admin);
        hexes.grantRole(capturerRole, signer);
    }

    // --- EIP-712 voucher helpers ---------------------------------------------------

    function _domainSeparator() internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256(
                    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
                ),
                keccak256(bytes("MiniKlaimHexes")),
                keccak256(bytes("1")),
                block.chainid,
                address(hexes)
            )
        );
    }

    function _signVoucher(uint256 pk, address player, uint256[] memory h3Ids, uint256 nonce)
        internal
        view
        returns (bytes memory)
    {
        bytes32 structHash = keccak256(
            abi.encode(CLAIM_RUN_TYPEHASH, player, keccak256(abi.encodePacked(h3Ids)), nonce)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _twoHexes() internal pure returns (uint256[] memory ids) {
        ids = new uint256[](2);
        ids[0] = HEX_A;
        ids[1] = HEX_B;
    }

    // Since v2 captures are recorded, not minted. Tokens come from mintTokens.

    function test_captureRecordsWithoutMinting() public {
        vm.prank(admin);
        hexes.capture(alice, HEX_A);
        assertEq(hexes.balanceOf(alice), 0);
        vm.expectRevert();
        hexes.ownerOf(HEX_A);
        assertEq(hexes.totalCaptures(), 1);
        assertEq(hexes.capturesByPlayer(alice), 1);
        assertEq(hexes.uniquePlayers(), 1);
    }

    function test_batchEmitsOneRecordedEvent() public {
        uint256[] memory ids = _twoHexes();
        vm.expectEmit(true, false, false, true, address(hexes));
        emit MiniKlaimHexes.HexesRecorded(alice, ids);
        vm.prank(admin);
        hexes.captureBatch(alice, ids);
        assertEq(hexes.totalCaptures(), 2);
        assertEq(hexes.balanceOf(alice), 0);
    }

    function _one(uint256 id) internal pure returns (uint256[] memory ids) {
        ids = new uint256[](1);
        ids[0] = id;
    }

    function _holders1(address a) internal pure returns (address[] memory h) {
        h = new address[](1);
        h[0] = a;
    }

    function _holders2(address a, address b) internal pure returns (address[] memory h) {
        h = new address[](2);
        h[0] = a;
        h[1] = b;
    }

    /// True when the last recorded logs hold an event with `topic0`.
    function _logged(Vm.Log[] memory logs, bytes32 topic0) internal pure returns (bool) {
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length > 0 && logs[i].topics[0] == topic0) return true;
        }
        return false;
    }

    // v4: recording a recapture never moves the token; the run is still fully counted.
    function test_recordingNeverMovesAToken() public {
        _mintFor(alice, _twoHexes(), 1);
        assertEq(hexes.ownerOf(HEX_A), alice);

        vm.recordLogs();
        vm.prank(admin);
        hexes.captureBatch(bob, _one(HEX_A));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertFalse(_logged(logs, keccak256("Transfer(address,address,uint256)")));
        assertFalse(_logged(logs, MiniKlaimHexes.HexRecaptured.selector));
        assertTrue(_logged(logs, MiniKlaimHexes.HexesRecorded.selector));

        assertEq(hexes.ownerOf(HEX_A), alice);
        assertEq(hexes.balanceOf(alice), 2);
        assertEq(hexes.balanceOf(bob), 0);
        assertEq(hexes.capturesByPlayer(bob), 1);
        assertEq(hexes.totalCaptures(), 1);
    }

    function test_singleCaptureNeverMovesAToken() public {
        _mintFor(alice, _one(HEX_A), 1);
        vm.prank(admin);
        hexes.capture(bob, HEX_A);
        assertEq(hexes.ownerOf(HEX_A), alice);
        assertEq(hexes.capturesByPlayer(bob), 1);
    }

    // The backend never sends a hex the player owns, so every id counts. The token holder
    // is no guide since v4: the earlier holder may be the one taking the hex back.
    function test_recordingCountsEveryIdWhoeverHoldsTheToken() public {
        _mintFor(alice, _twoHexes(), 1);
        vm.prank(admin);
        hexes.captureBatch(bob, _twoHexes());
        vm.prank(admin);
        hexes.captureBatch(alice, _twoHexes());
        assertEq(hexes.capturesByPlayer(bob), 2);
        assertEq(hexes.capturesByPlayer(alice), 2);
        assertEq(hexes.totalCaptures(), 4);
        // Alice took both back while still holding the tokens: nothing moved, nothing to pay.
        assertEq(hexes.ownerOf(HEX_A), alice);
        assertEq(hexes.ownerOf(HEX_B), alice);
    }

    function test_onlyCapturerRoleCanCapture() public {
        vm.expectRevert();
        vm.prank(alice);
        hexes.capture(alice, HEX_A);
    }

    function test_playerCannotTransfer() public {
        _mintFor(alice, _twoHexes(), 1);

        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.TransfersDisabled.selector);
        hexes.transferFrom(alice, bob, HEX_A);
    }

    function test_playerCannotTransferAfterApprove() public {
        _mintFor(alice, _twoHexes(), 1);

        vm.prank(alice);
        hexes.approve(bob, HEX_A);

        vm.prank(bob);
        vm.expectRevert(MiniKlaimHexes.TransfersDisabled.selector);
        hexes.transferFrom(alice, bob, HEX_A);
    }

    function test_tokenUriReflectsBase() public {
        _mintFor(alice, _twoHexes(), 1);
        string memory uri = hexes.tokenURI(HEX_A);
        // HEX_A in decimal:
        assertEq(uri, "https://miniklaim.fun/api/hexes/631246145620247551");
    }

    function test_adminCanUpdateBaseUri() public {
        _mintFor(alice, _twoHexes(), 1);

        vm.prank(admin);
        hexes.setBaseURI("https://example.com/h/");
        assertEq(hexes.tokenURI(HEX_A), "https://example.com/h/631246145620247551");
    }

    function test_nonAdminCannotUpdateBaseUri() public {
        vm.prank(alice);
        vm.expectRevert();
        hexes.setBaseURI("https://example.com/h/");
    }

    // --- claimRun (player-submitted, voucher-gated) --------------------------------

    function test_claimRunWithValidVoucherCapturesToSender() public {
        uint256[] memory ids = _twoHexes();
        bytes memory sig = _signVoucher(SIGNER_PK, alice, ids, 1);

        vm.prank(alice);
        hexes.claimRun(ids, 1, sig);

        assertEq(hexes.balanceOf(alice), 0);
        assertEq(hexes.capturesByPlayer(alice), 2);
        assertEq(hexes.totalClaimRuns(), 1);
    }

    function test_claimRunRejectsForgedSigner() public {
        uint256[] memory ids = _twoHexes();
        // 0xBAD is not a CAPTURER_ROLE key.
        bytes memory sig = _signVoucher(0xBAD, alice, ids, 1);

        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.InvalidVoucher.selector);
        hexes.claimRun(ids, 1, sig);
    }

    function test_claimRunRejectsVoucherForAnotherPlayer() public {
        uint256[] memory ids = _twoHexes();
        // Voucher names bob, but alice tries to redeem it -> structHash binds to msg.sender.
        bytes memory sig = _signVoucher(SIGNER_PK, bob, ids, 1);

        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.InvalidVoucher.selector);
        hexes.claimRun(ids, 1, sig);
    }

    function test_claimRunRejectsNonceReplay() public {
        uint256[] memory ids = _twoHexes();
        bytes memory sig = _signVoucher(SIGNER_PK, alice, ids, 7);

        vm.prank(alice);
        hexes.claimRun(ids, 7, sig);

        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.NonceAlreadyUsed.selector);
        hexes.claimRun(ids, 7, sig);
    }

    function test_metricsCountUniquePlayersAndCaptures() public {
        uint256[] memory aliceIds = new uint256[](1);
        aliceIds[0] = HEX_A;
        vm.prank(alice);
        hexes.claimRun(aliceIds, 1, _signVoucher(SIGNER_PK, alice, aliceIds, 1));

        uint256[] memory bobIds = new uint256[](1);
        bobIds[0] = HEX_B;
        vm.prank(bob);
        hexes.claimRun(bobIds, 2, _signVoucher(SIGNER_PK, bob, bobIds, 2));

        assertEq(hexes.uniquePlayers(), 2);
        assertEq(hexes.totalCaptures(), 2);
        assertEq(hexes.capturesByPlayer(alice), 1);
        assertEq(hexes.totalClaimRuns(), 2);
    }

    // --- adminImport (migration) ---------------------------------------------------

    function test_adminImportMintsToOwners() public {
        address[] memory players = new address[](2);
        players[0] = alice;
        players[1] = bob;
        uint256[] memory ids = _twoHexes();

        vm.prank(admin);
        hexes.adminImport(players, ids);

        assertEq(hexes.ownerOf(HEX_A), alice);
        assertEq(hexes.ownerOf(HEX_B), bob);
        assertEq(hexes.uniquePlayers(), 2);
    }

    function test_nonAdminCannotImport() public {
        address[] memory players = new address[](1);
        players[0] = alice;
        uint256[] memory ids = new uint256[](1);
        ids[0] = HEX_A;

        vm.prank(alice);
        vm.expectRevert();
        hexes.adminImport(players, ids);
    }

    // --- mintTokens (player-paid, voucher-gated) -----------------------------------

    function _signMint(uint256 pk, address player, uint256[] memory h3Ids, uint256 nonce, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        bytes32 structHash = keccak256(
            abi.encode(MINT_TOKENS_TYPEHASH, player, keccak256(abi.encodePacked(h3Ids)), nonce, deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _mintFor(address player, uint256[] memory ids, uint256 nonce) internal {
        uint256 deadline = block.timestamp + 600;
        bytes memory sig = _signMint(SIGNER_PK, player, ids, nonce, deadline);
        vm.prank(player);
        hexes.mintTokens(ids, nonce, deadline, sig);
    }

    function test_mintTokensMintsToCallerWithoutRecounting() public {
        vm.prank(admin);
        hexes.captureBatch(alice, _twoHexes());
        _mintFor(alice, _twoHexes(), 9);
        assertEq(hexes.ownerOf(HEX_A), alice);
        assertEq(hexes.ownerOf(HEX_B), alice);
        assertEq(hexes.totalTokensMinted(), 2);
        assertEq(hexes.totalCaptures(), 2);
    }

    function test_mintTokensSkipsExistingTokens() public {
        uint256[] memory one = new uint256[](1);
        one[0] = HEX_A;
        _mintFor(bob, one, 1);
        // A stale voucher naming HEX_A for alice cannot take bob's token.
        _mintFor(alice, _twoHexes(), 2);
        assertEq(hexes.ownerOf(HEX_A), bob);
        assertEq(hexes.ownerOf(HEX_B), alice);
        assertEq(hexes.totalTokensMinted(), 2);
    }

    // --- mintTokensFor (relayer-paid) -----------------------------------------------

    function test_mintTokensForMintsToPlayerWithoutRecounting() public {
        vm.prank(admin);
        hexes.captureBatch(alice, _twoHexes());
        vm.prank(signer);
        hexes.mintTokensFor(alice, _twoHexes());
        assertEq(hexes.ownerOf(HEX_A), alice);
        assertEq(hexes.ownerOf(HEX_B), alice);
        assertEq(hexes.totalTokensMinted(), 2);
        assertEq(hexes.totalCaptures(), 2);
    }

    function test_mintTokensForSkipsExistingTokens() public {
        uint256[] memory one = new uint256[](1);
        one[0] = HEX_A;
        _mintFor(bob, one, 1);
        vm.prank(signer);
        hexes.mintTokensFor(alice, _twoHexes());
        assertEq(hexes.ownerOf(HEX_A), bob);
        assertEq(hexes.ownerOf(HEX_B), alice);
        assertEq(hexes.totalTokensMinted(), 2);
    }

    // --- v4 mint: mints new tokens and moves stale ones, paid by whoever mints --------

    function _signMintV4(
        uint256 pk,
        address player,
        uint256[] memory h3Ids,
        address[] memory holders,
        uint256 nonce,
        uint256 deadline
    ) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(
            abi.encode(
                MINT_TOKENS_V4_TYPEHASH,
                player,
                keccak256(abi.encodePacked(h3Ids)),
                keccak256(abi.encodePacked(holders)),
                nonce,
                deadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _mintV4(address player, uint256[] memory ids, address[] memory holders, uint256 nonce)
        internal
    {
        uint256 deadline = block.timestamp + 600;
        bytes memory sig = _signMintV4(SIGNER_PK, player, ids, holders, nonce, deadline);
        vm.prank(player);
        hexes.mintTokens(ids, holders, nonce, deadline, sig);
    }

    function test_mintV4MovesStaleTokenAndMintsNewOne() public {
        _mintFor(alice, _one(HEX_A), 1);
        vm.prank(admin);
        hexes.captureBatch(bob, _twoHexes());
        uint256 capturesBefore = hexes.totalCaptures();

        vm.expectEmit(true, true, true, false, address(hexes));
        emit MiniKlaimHexes.HexRecaptured(alice, bob, HEX_A);
        vm.expectEmit(true, true, false, true, address(hexes));
        emit MiniKlaimHexes.TokensMinted(bob, 7, 1);
        vm.expectEmit(true, true, false, true, address(hexes));
        emit MiniKlaimHexes.TokensMoved(bob, 7, 1);
        _mintV4(bob, _twoHexes(), _holders2(alice, address(0)), 7);

        assertEq(hexes.ownerOf(HEX_A), bob);
        assertEq(hexes.ownerOf(HEX_B), bob);
        assertEq(hexes.balanceOf(alice), 0);
        assertEq(hexes.balanceOf(bob), 2);
        assertEq(hexes.totalTokensMinted(), 2);
        // Minting or moving is no capture.
        assertEq(hexes.totalCaptures(), capturesBefore);
    }

    // The race the holders guard closes: bob's voucher names alice as holder, but carol
    // recaptured and minted first. Bob's voucher must not take carol's token.
    function test_mintV4SkipsAHexWhoseHolderChangedAfterSigning() public {
        _mintFor(alice, _one(HEX_A), 1);
        uint256 deadline = block.timestamp + 600;
        bytes memory bobSig = _signMintV4(SIGNER_PK, bob, _one(HEX_A), _holders1(alice), 8, deadline);

        _mintV4(carol, _one(HEX_A), _holders1(alice), 9);
        assertEq(hexes.ownerOf(HEX_A), carol);

        vm.prank(bob);
        hexes.mintTokens(_one(HEX_A), _holders1(alice), 8, deadline, bobSig);
        assertEq(hexes.ownerOf(HEX_A), carol);
        assertEq(hexes.balanceOf(bob), 0);
    }

    // Same guard for a hex that had no token when signed but was minted since.
    function test_mintV4SkipsAHexMintedAfterSigning() public {
        uint256 deadline = block.timestamp + 600;
        bytes memory bobSig = _signMintV4(SIGNER_PK, bob, _one(HEX_A), _holders1(address(0)), 8, deadline);
        _mintFor(alice, _one(HEX_A), 1);
        vm.prank(bob);
        hexes.mintTokens(_one(HEX_A), _holders1(address(0)), 8, deadline, bobSig);
        assertEq(hexes.ownerOf(HEX_A), alice);
    }

    function test_mintV4SkipsATokenTheCallerHolds() public {
        _mintFor(alice, _one(HEX_A), 1);
        _mintV4(alice, _one(HEX_A), _holders1(alice), 2);
        assertEq(hexes.ownerOf(HEX_A), alice);
        assertEq(hexes.totalTokensMinted(), 1);
    }

    // Known limit, kept by design (no per-hex owner on-chain, which would cost the relayer
    // a storage write per recorded token): a voucher signed before the earlier holder took
    // the hex back in the game can still pull the token until its deadline. The game
    // owner can always pull it back with their own mint. The backend keeps the deadline
    // short to keep this window small.
    function test_mintV4VoucherSignedBeforeARetakeWorksOnlyUntilDeadline() public {
        _mintFor(alice, _one(HEX_A), 1);
        vm.prank(admin);
        hexes.captureBatch(bob, _one(HEX_A));
        uint256 deadline = block.timestamp + 300;
        bytes memory bobSig = _signMintV4(SIGNER_PK, bob, _one(HEX_A), _holders1(alice), 8, deadline);
        vm.prank(admin);
        hexes.captureBatch(alice, _one(HEX_A)); // alice retakes; no token moves

        vm.warp(deadline + 1);
        vm.prank(bob);
        vm.expectRevert(MiniKlaimHexes.VoucherExpired.selector);
        hexes.mintTokens(_one(HEX_A), _holders1(alice), 8, deadline, bobSig);
        assertEq(hexes.ownerOf(HEX_A), alice);
    }

    function test_mintV4RejectsLengthMismatch() public {
        uint256 deadline = block.timestamp + 600;
        address[] memory holders = _holders1(address(0));
        bytes memory sig = _signMintV4(SIGNER_PK, alice, _twoHexes(), holders, 1, deadline);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.LengthMismatch.selector);
        hexes.mintTokens(_twoHexes(), holders, 1, deadline, sig);
    }

    function test_mintV4RejectsForgedSignerOtherPlayerChangedHoldersAndReplay() public {
        uint256 deadline = block.timestamp + 600;
        address[] memory none = _holders2(address(0), address(0));
        bytes memory forged = _signMintV4(0xBAD, alice, _twoHexes(), none, 1, deadline);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.InvalidVoucher.selector);
        hexes.mintTokens(_twoHexes(), none, 1, deadline, forged);

        bytes memory forBob = _signMintV4(SIGNER_PK, bob, _twoHexes(), none, 2, deadline);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.InvalidVoucher.selector);
        hexes.mintTokens(_twoHexes(), none, 2, deadline, forBob);

        // Changing the holders the backend signed breaks the signature.
        bytes memory good = _signMintV4(SIGNER_PK, alice, _twoHexes(), none, 3, deadline);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.InvalidVoucher.selector);
        hexes.mintTokens(_twoHexes(), _holders2(bob, address(0)), 3, deadline, good);

        // A v2 voucher does not pass as a v4 one.
        bytes memory v2sig = _signMint(SIGNER_PK, alice, _twoHexes(), 4, deadline);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.InvalidVoucher.selector);
        hexes.mintTokens(_twoHexes(), none, 4, deadline, v2sig);

        bytes memory once = _signMintV4(SIGNER_PK, alice, _twoHexes(), none, 5, deadline);
        vm.prank(alice);
        hexes.mintTokens(_twoHexes(), none, 5, deadline, once);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.NonceAlreadyUsed.selector);
        hexes.mintTokens(_twoHexes(), none, 5, deadline, once);
    }

    // The v2 entry point still never moves a token (vouchers in flight at the upgrade).
    function test_v2MintStillSkipsAStaleToken() public {
        _mintFor(alice, _one(HEX_A), 1);
        vm.prank(admin);
        hexes.captureBatch(bob, _one(HEX_A));
        _mintFor(bob, _one(HEX_A), 2);
        assertEq(hexes.ownerOf(HEX_A), alice);
    }

    function test_mintTokensForV4MovesStaleToken() public {
        _mintFor(alice, _one(HEX_A), 1);
        vm.prank(admin);
        hexes.captureBatch(bob, _twoHexes());
        vm.prank(signer);
        hexes.mintTokensFor(bob, _twoHexes(), _holders2(alice, address(0)));
        assertEq(hexes.ownerOf(HEX_A), bob);
        assertEq(hexes.ownerOf(HEX_B), bob);
        assertEq(hexes.totalTokensMinted(), 2);
    }

    function test_mintTokensForV4SkipsChangedHolderAndOnlyCapturer() public {
        _mintFor(carol, _one(HEX_A), 1);
        vm.prank(signer);
        hexes.mintTokensFor(bob, _one(HEX_A), _holders1(alice));
        assertEq(hexes.ownerOf(HEX_A), carol);

        vm.prank(alice);
        vm.expectRevert();
        hexes.mintTokensFor(alice, _one(HEX_A), _holders1(carol));

        vm.prank(signer);
        vm.expectRevert(MiniKlaimHexes.LengthMismatch.selector);
        hexes.mintTokensFor(bob, _twoHexes(), _holders1(carol));
    }

    // A moved token stays locked to players like any other.
    function test_movedTokenCannotBeTransferredByPlayer() public {
        _mintFor(alice, _one(HEX_A), 1);
        _mintV4(bob, _one(HEX_A), _holders1(alice), 2);
        vm.prank(bob);
        vm.expectRevert(MiniKlaimHexes.TransfersDisabled.selector);
        hexes.transferFrom(bob, alice, HEX_A);
    }

    function test_mintTokensForOnlyCapturer() public {
        vm.prank(alice);
        vm.expectRevert();
        hexes.mintTokensFor(alice, _twoHexes());
    }

    function test_mintTokensRejectsExpiredVoucher() public {
        uint256[] memory ids = _twoHexes();
        uint256 deadline = block.timestamp + 60;
        bytes memory sig = _signMint(SIGNER_PK, alice, ids, 1, deadline);
        vm.warp(deadline + 1);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.VoucherExpired.selector);
        hexes.mintTokens(ids, 1, deadline, sig);
    }

    function test_mintTokensRejectsForgedSignerOtherPlayerAndReplay() public {
        uint256[] memory ids = _twoHexes();
        uint256 deadline = block.timestamp + 60;

        bytes memory forged = _signMint(0xBAD, alice, ids, 1, deadline);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.InvalidVoucher.selector);
        hexes.mintTokens(ids, 1, deadline, forged);

        bytes memory bobs = _signMint(SIGNER_PK, bob, ids, 2, deadline);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.InvalidVoucher.selector);
        hexes.mintTokens(ids, 2, deadline, bobs);

        bytes memory good = _signMint(SIGNER_PK, alice, ids, 3, deadline);
        vm.prank(alice);
        hexes.mintTokens(ids, 3, deadline, good);
        vm.prank(alice);
        vm.expectRevert(MiniKlaimHexes.NonceAlreadyUsed.selector);
        hexes.mintTokens(ids, 3, deadline, good);
    }

    // --- UUPS upgrade from the live v1 ---------------------------------------------

    function test_upgradeFromV1KeepsTokensAndCounters() public {
        MiniKlaimHexesV1 v1impl = new MiniKlaimHexesV1();
        ERC1967Proxy proxy = new ERC1967Proxy(
            address(v1impl), abi.encodeCall(MiniKlaimHexesV1.initialize, (admin, "u/"))
        );
        MiniKlaimHexesV1 v1 = MiniKlaimHexesV1(address(proxy));
        vm.prank(admin);
        v1.captureBatch(alice, _twoHexes());
        assertEq(v1.balanceOf(alice), 2);

        MiniKlaimHexes v2impl = new MiniKlaimHexes();
        vm.prank(admin);
        v1.upgradeToAndCall(address(v2impl), "");
        MiniKlaimHexes v2 = MiniKlaimHexes(address(proxy));

        // Everything minted on v1 survives.
        assertEq(v2.ownerOf(HEX_A), alice);
        assertEq(v2.ownerOf(HEX_B), alice);
        assertEq(v2.totalCaptures(), 2);
        assertEq(v2.uniquePlayers(), 1);
        assertEq(v2.capturesByPlayer(alice), 2);
        assertEq(v2.totalTokensMinted(), 0);

        // Recording never moves a v1 token (v4); a new hex is only recorded.
        uint256[] memory ids = new uint256[](2);
        ids[0] = HEX_A;
        ids[1] = 0x8c2a306638785ff;
        vm.prank(admin);
        v2.captureBatch(bob, ids);
        assertEq(v2.ownerOf(HEX_A), alice);
        assertEq(v2.balanceOf(bob), 0);
        assertEq(v2.totalCaptures(), 4);
        assertEq(v2.uniquePlayers(), 2);
    }

    // The live upgrade: v3 (Celo since 2026-11-17) to this version keeps every token,
    // counter and used nonce, and changes only what recording and minting do.
    function test_upgradeFromV3KeepsStateAndStopsMovesAtRecord() public {
        MiniKlaimHexesV3 v3impl = new MiniKlaimHexesV3();
        ERC1967Proxy proxy = new ERC1967Proxy(
            address(v3impl), abi.encodeCall(MiniKlaimHexesV3.initialize, (admin, "u/"))
        );
        MiniKlaimHexesV3 v3 = MiniKlaimHexesV3(address(proxy));
        bytes32 role = v3.CAPTURER_ROLE();
        vm.prank(admin);
        v3.grantRole(role, signer);

        // On v3: alice mints A and B, bob recaptures A, which moves it (relayer pays).
        vm.prank(admin);
        v3.captureBatch(alice, _twoHexes());
        vm.prank(signer);
        v3.mintTokensFor(alice, _twoHexes());
        vm.prank(admin);
        v3.captureBatch(bob, _one(HEX_A));
        assertEq(v3.ownerOf(HEX_A), bob);
        uint256 deadline = block.timestamp + 600;
        bytes32 structHash = keccak256(
            abi.encode(MINT_TOKENS_TYPEHASH, carol, keccak256(abi.encodePacked(_one(HEX_B))), uint256(77), deadline)
        );
        bytes32 dom = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("MiniKlaimHexes")),
                keccak256(bytes("1")),
                block.chainid,
                address(proxy)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, keccak256(abi.encodePacked("\x19\x01", dom, structHash)));
        vm.prank(carol);
        v3.mintTokens(_one(HEX_B), 77, deadline, abi.encodePacked(r, s, v)); // skipped: B exists, nonce used

        MiniKlaimHexes v4impl = new MiniKlaimHexes();
        vm.prank(admin);
        v3.upgradeToAndCall(address(v4impl), "");
        MiniKlaimHexes v4 = MiniKlaimHexes(address(proxy));

        assertEq(v4.ownerOf(HEX_A), bob);
        assertEq(v4.ownerOf(HEX_B), alice);
        assertEq(v4.totalCaptures(), 3);
        assertEq(v4.capturesByPlayer(alice), 2);
        assertEq(v4.capturesByPlayer(bob), 1);
        assertEq(v4.uniquePlayers(), 2);
        assertEq(v4.totalTokensMinted(), 2);
        assertTrue(v4.usedNonces(77));
        assertTrue(v4.hasRole(role, signer));

        // On v4: carol recaptures B; it stays with alice until carol mints and pays.
        vm.prank(admin);
        v4.captureBatch(carol, _one(HEX_B));
        assertEq(v4.ownerOf(HEX_B), alice);
        vm.prank(signer);
        v4.mintTokensFor(carol, _one(HEX_B), _holders1(alice));
        assertEq(v4.ownerOf(HEX_B), carol);
        assertEq(v4.balanceOf(alice), 0);
    }

    function test_nonAdminCannotUpgrade() public {
        MiniKlaimHexes impl = new MiniKlaimHexes();
        vm.prank(alice);
        vm.expectRevert();
        hexes.upgradeToAndCall(address(impl), "");
    }
}
