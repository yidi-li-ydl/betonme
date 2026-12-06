import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, ZeroHash, id, parseUnits } from 'ethers';

test('escrow pays each outcome once and enforces referee and deadline boundaries', async t => {
  const machine = ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai', time: new Date('2030-01-01T00:00:00Z') } });
  t.after(() => machine.disconnect());
  const provider = new BrowserProvider(machine, undefined, { cacheTimeout: -1 });
  const [participant, referee, beneficiary, thirdParty] = await Promise.all(
    [0, 1, 2, 3].map(index => provider.getSigner(index))
  );
  const goldGoal = JSON.parse(readFileSync('dist/token.json'));
  const token = await new ContractFactory(goldGoal.abi, goldGoal.bytecode, participant).deploy();
  assert.equal(await provider.getCode(await token.getAddress()), goldGoal.runtime);
  assert.equal(await token.name(), 'Gold Goal');
  await (await token.claim()).wait();
  await assert.rejects(token.claim.staticCall());
  const { abi, bytecode, runtime, tokenSlots } = JSON.parse(readFileSync('dist/contract.json'));
  const escrow = await new ContractFactory(abi, bytecode, participant).deploy(await token.getAddress());
  const address = await escrow.getAddress();
  let expected = runtime;
  for (const { start, length } of tokenSlots) {
    expected = expected.slice(0, start * 2)
      + (await token.getAddress()).slice(2).toLowerCase().padStart(length * 2, '0')
      + expected.slice((start + length) * 2);
  }
  assert.equal(await provider.getCode(address), '0x' + expected);

  const stake = parseUnits('100', 6);
  const claimed = parseUnits('1000', 6);
  assert.equal(await token.balanceOf(participant.address), claimed);
  await (await token.approve(address, stake * 3n)).wait();
  const { timestamp } = await provider.getBlock('latest');
  const goal = timestamp + 600;
  const review = goal + 600;
  const make = digest => escrow.create(stake, goal, review, referee.address, beneficiary.address, digest);
  await assert.rejects(make(ZeroHash));
  for (let index = 1; index <= 3; index++) {
    await (await make(id('Test goal ' + index))).wait();
  }
  assert.equal(await token.balanceOf(address), stake * 3n);
  await assert.rejects(escrow.connect(referee).resolve.staticCall(1, true));
  await assert.rejects(escrow.refund.staticCall(3));

  const advance = async seconds => {
    await machine.request({ method: 'evm_increaseTime', params: [seconds] });
    await machine.request({ method: 'evm_mine', params: [] });
  };
  await advance(601);
  await assert.rejects(escrow.connect(thirdParty).resolve.staticCall(1, true));
  await (await escrow.connect(referee).resolve(1, true)).wait();
  await (await escrow.connect(referee).resolve(2, false)).wait();
  await assert.rejects(escrow.connect(referee).resolve.staticCall(2, false));
  assert.equal(await token.balanceOf(participant.address), claimed - stake * 2n);
  assert.equal(await token.balanceOf(beneficiary.address), stake);

  await advance(600);
  await assert.rejects(escrow.connect(referee).resolve.staticCall(3, false));
  await (await escrow.connect(thirdParty).refund(3)).wait();
  await assert.rejects(escrow.refund.staticCall(3));
  assert.equal(await token.balanceOf(address), 0n);
  assert.equal(await token.balanceOf(participant.address), claimed - stake);
  assert.equal((await escrow.commitments(3)).status, 4n);
});
