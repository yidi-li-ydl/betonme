import {createServer} from 'node:http';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {Contract, ContractFactory, JsonRpcProvider, Wallet} from 'ethers';

const port = 8790;
const chainId = 421614;
const provider = new JsonRpcProvider('https://sepolia-rollup.arbitrum.io/rpc', chainId, {staticNetwork: true});
const goldGoal = '0x3d8C53E8E13B964adf3C19720373378e68F73A94';
const artifact = JSON.parse(await readFile('dist/sponsored-contract.json', 'utf8'));
const stateDirectory = '.relay';

async function readState(file) {
  try {
    return await readFile(stateDirectory + '/' + file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

await mkdir(stateDirectory, {recursive: true, mode: 0o700});
let privateKey = await readState('key');
if (!privateKey) {
  privateKey = Wallet.createRandom().privateKey;
  await writeFile(stateDirectory + '/key', privateKey, {mode: 0o600, flag: 'wx'});
}
const relay = new Wallet(privateKey.trim(), provider);
const state = JSON.parse(await readState('deployment.json') ?? 'null');
console.log('Arbitrum Sepolia relay address:', relay.address);

async function networkFees() {
  const baseFee = (await provider.getBlock('latest')).baseFeePerGas;
  return {maxFeePerGas: baseFee * 2n, maxPriorityFeePerGas: 0n};
}

if (process.argv.includes('--deploy')) {
  if (state) throw new Error('Sponsored BetOnMe is already configured at ' + state.address);
  const waiting = JSON.parse(await readState('deployment-pending.json') ?? 'null');
  let hash = waiting?.hash;
  if (!hash) {
    const factory = new ContractFactory(artifact.abi, artifact.bytecode, relay);
    const tx = await factory.getDeployTransaction(goldGoal);
    const [gas, fees, balance] = await Promise.all([
      provider.estimateGas({...tx, from: relay.address}),
      networkFees(),
      provider.getBalance(relay.address),
    ]);
    const gasLimit = gas * 130n / 100n;
    if (balance < gasLimit * fees.maxFeePerGas) throw new Error('The relay wallet needs Arbitrum Sepolia test ETH before deployment.');
    const contract = await factory.deploy(goldGoal, {gasLimit, ...fees});
    hash = contract.deploymentTransaction().hash;
    await writeFile(stateDirectory + '/deployment-pending.json', JSON.stringify({hash}), {mode: 0o600});
  }
  console.log('Waiting for deployment:', hash);
  const receipt = await provider.waitForTransaction(hash, 1, 120000);
  if (!receipt) throw new Error('Deployment is pending. Run the same command to resume.');
  if (receipt.status !== 1) throw new Error('Sponsored BetOnMe deployment failed.');
  await writeFile(stateDirectory + '/deployment.json', JSON.stringify({
    address: receipt.contractAddress, block: receipt.blockNumber,
  }), {mode: 0o600});
  console.log('Sponsored BetOnMe:', receipt.contractAddress);
  process.exit(0);
}

let busy = false;
async function submit(body, timeout) {
  if (!state) throw new Error('Sponsored BetOnMe must be deployed first.');
  if (!/^[1-9][0-9]{0,76}$/.test(body.id)) throw new Error('Invalid commitment ID.');
  if (!timeout && (typeof body.achieved !== 'boolean' || !/^0x[0-9a-f]{130}$/i.test(body.signature))) {
    throw new Error('Invalid referee signature.');
  }
  if (busy) throw new Error('The relay is processing another request. Try again in a moment.');
  busy = true;
  try {
    const contract = new Contract(state.address, artifact.abi, relay);
    const method = timeout ? contract.refund : contract.resolve;
    const args = timeout ? [body.id] : [body.id, body.achieved, body.signature];
    const [estimate, fees, budget] = await Promise.all([
      method.estimateGas(...args), networkFees(), contract.settlementBudget(body.id),
    ]);
    const gasLimit = estimate * 130n / 100n;
    if (gasLimit * fees.maxFeePerGas > budget) throw new Error('The prepaid budget is below the current relay fee cap. Retry when gas fees fall.');
    const transaction = await method(...args, {...fees, gasLimit});
    return {hash: transaction.hash};
  } finally {
    busy = false;
  }
}

const files = new Map([
  ['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']], ['/ethers.min.js', ['ethers.min.js', 'text/javascript']],
  ['/contract.json', ['contract.json', 'application/json']], ['/token.json', ['token.json', 'application/json']],
  ['/sponsored-contract.json', ['sponsored-contract.json', 'application/json']],
]);
function json(response, status, data) {
  response.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
  response.end(JSON.stringify(data));
}

createServer(async (request, response) => {
  const origin = 'http://127.0.0.1:' + port;
  const path = new URL(request.url, origin).pathname;
  if (request.headers.host !== '127.0.0.1:' + port) return json(response, 403, {error: 'Invalid host.'});
  try {
    if (request.method === 'GET' && path === '/api/sponsorship') {
      return json(response, 200, state ? {enabled: true, ...state} : {enabled: false, relay: relay.address});
    }
    if (request.method === 'GET' && path === '/api/quote') {
      const fees = await networkFees();
      return json(response, 200, {settlementFee: (fees.maxFeePerGas * 250_000n).toString()});
    }
    if (request.method === 'POST' && ['/api/verdict', '/api/refund'].includes(path)) {
      if (request.headers.origin !== origin) return json(response, 403, {error: 'Invalid origin.'});
      let body = '';
      for await (const chunk of request) {
        body += chunk.toString();
        if (body.length > 2048) return json(response, 413, {error: 'Request is too large.'});
      }
      return json(response, 200, await submit(JSON.parse(body), path === '/api/refund'));
    }
    const file = files.get(path);
    if (request.method !== 'GET' || !file) return json(response, 404, {error: 'Not found.'});
    const content = await readFile('dist/' + file[0]);
    response.writeHead(200, {'Content-Type': file[1], 'Cache-Control': 'no-store'});
    response.end(content);
  } catch (error) {
    json(response, 400, {error: error.shortMessage ?? error.message});
  }
}).listen(port, '127.0.0.1', () => console.log('BetOnMe relay preview: http://127.0.0.1:' + port));
