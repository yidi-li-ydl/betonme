import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import solc from 'solc';

const source = 'contracts/BetOnMe.sol';
const sponsoredSource = 'contracts/SponsoredBetOnMe.sol';
const tokenSource = 'contracts/GoldGoal.sol';
const input = {
  language: 'Solidity',
  sources: Object.fromEntries([source, tokenSource, sponsoredSource].map(path => [path, { content: readFileSync(path, 'utf8') }])),
  settings: {
    evmVersion: 'paris',
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode'] } },
  },
};
const output = JSON.parse(solc.compile(JSON.stringify(input), {
  import: path => ({ contents: readFileSync('node_modules/' + path, 'utf8') }),
}));
for (const diagnostic of output.errors ?? []) console.error(diagnostic.formattedMessage);
if (!output.contracts?.[source]?.BetOnMe) process.exit(1);
const { abi, evm } = output.contracts[source].BetOnMe;
const { object, immutableReferences } = evm.deployedBytecode;
writeFileSync('dist/contract.json', JSON.stringify({
  abi,
  bytecode: '0x' + evm.bytecode.object,
  runtime: object,
  tokenSlots: Object.values(immutableReferences).flat(),
}));
copyFileSync('node_modules/ethers/dist/ethers.min.js', 'dist/ethers.min.js');
copyFileSync('node_modules/ethers/LICENSE.md', 'dist/ethers-LICENSE.md');

const testToken = output.contracts[tokenSource].GoldGoal;
writeFileSync('dist/token.json', JSON.stringify({
  abi: testToken.abi,
  bytecode: '0x' + testToken.evm.bytecode.object,
  runtime: '0x' + testToken.evm.deployedBytecode.object,
}));

const sponsored = output.contracts[sponsoredSource].SponsoredBetOnMe;
writeFileSync('dist/sponsored-contract.json', JSON.stringify({
  abi: sponsored.abi,
  bytecode: '0x' + sponsored.evm.bytecode.object,
}));
