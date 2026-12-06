import {
  BrowserProvider, JsonRpcProvider, Contract, ContractFactory, formatUnits, getAddress,
  parseUnits, randomBytes, solidityPackedKeccak256, toQuantity, ZeroAddress,
} from './ethers.min.js';

const $ = id => document.getElementById(id);
const rpc = 'https://sepolia-rollup.arbitrum.io/rpc';
const chainId = '0x66eee';
const explorer = 'https://sepolia.arbiscan.io';
const testTokenArtifact = () => fetch('./token.json').then(response => response.json());
const reader = new JsonRpcProvider(rpc, 421614, { staticNetwork: true });
const artifact = () => fetch('./contract.json').then(response => response.json());
const tokenAbi = [
  'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
];
const saved = (key, fallback) => JSON.parse(localStorage.getItem(key) ?? JSON.stringify(fallback));
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const idsKey = () => 'betonme:ids:' + address;
const statuses = ['Missing', 'Active', 'Achieved · stake returned', 'Failed · sent to beneficiary', 'Timed out · stake returned'];

let busy = false;
let account;
let selectedAccount;
const deployedEscrow = '0xE19f6c5a0024B167E00A7e426b7af2eEDAc08cDD';
let address;
let token;
function message(text = '') {
  $('message').hidden = !text;
  $('message').textContent = text;
}

async function run(operation, report = true) {
  if (busy) return;
  busy = true;
  for (const button of document.querySelectorAll('button')) button.disabled = true;
  if (report) message();
  try {
    await operation();
  } catch (error) {
    if (report) {
      const walletError = error.info?.error ?? error;
      const detail = walletError.data?.originalError?.message ?? walletError.data?.message;
      message(detail ?? walletError.message ?? error.shortMessage ?? 'The transaction could not be sent.');
    }
  } finally {
    busy = false;
    for (const button of document.querySelectorAll('button')) button.disabled = false;
  }
}

async function signer({ allowPermissionPrompt = false } = {}) {
  if (!window.ethereum) throw new Error('Open this page in a browser with an Ethereum wallet.');
  const request = (method, params) => window.ethereum.request({ method, params });
  await request('eth_requestAccounts');
  if (await request('eth_chainId') !== chainId) {
    try {
      await request('wallet_switchEthereumChain', [{ chainId }]);
    } catch (error) {
      if (error.code !== 4902) throw error;
      await request('wallet_addEthereumChain', [{
        chainId, chainName: 'Arbitrum Sepolia', rpcUrls: [rpc], blockExplorerUrls: [explorer],
        nativeCurrency: { name: 'Sepolia ETH', symbol: 'ETH', decimals: 18 },
      }]);
      await request('wallet_switchEthereumChain', [{ chainId }]);
    }
  }
  let accounts = (await request('eth_accounts')).map(getAddress);
  if (selectedAccount && !accounts.includes(selectedAccount) && allowPermissionPrompt) {
    await request('wallet_requestPermissions', [{ eth_accounts: {} }]);
    accounts = (await request('eth_accounts')).map(getAddress);
  }
  showWalletChoices(accounts);
  const target = selectedAccount ?? accounts[0];
  if (!target || !accounts.includes(target)) {
    updateAccount();
    throw new Error('Allow the selected address in MetaMask, then click Connect wallet again.');
  }
  const wallet = new BrowserProvider(window.ethereum);
  const activeSigner = await wallet.getSigner(target);
  updateAccount(await activeSigner.getAddress());
  return activeSigner;
}

async function transactionFees() {
  const block = await reader.getBlock('latest');
  if (block?.baseFeePerGas == null) throw new Error('Could not read the current Arbitrum base fee. Try again.');
  return { maxFeePerGas: block.baseFeePerGas * 2n, maxPriorityFeePerGas: 0n };
}

async function transactionSigner() {
  const activeSigner = await signer();
  const balance = await activeSigner.provider.getBalance(await activeSigner.getAddress());
  if (balance === 0n) {
    throw new Error('This wallet has 0 ETH on Arbitrum Sepolia. Get test ETH using the faucet link above, then retry.');
  }
  return activeSigner;
}

function updateAccount(next) {
  account = next && getAddress(next);
  $('connect').textContent = account ? 'Use wallet' : 'Connect wallet';
  $('connected-wallet').hidden = !account;
  $('connected-wallet').textContent = account ? 'Connected wallet ' + account : '';
  if (!account) $('token-balance').hidden = true;
  if (account && !$('wallet-address').value) $('wallet-address').value = account;
}

function showWalletChoices(accounts) {
  const options = accounts.map(address => {
    const option = document.createElement('option');
    option.value = address;
    return option;
  });
  $('wallet-accounts').replaceChildren(...options);
}

async function escrow(runner = reader, target = address) {
  if (!target) throw new Error('Load or deploy a BetOnMe contract in testnet setup.');
  return new Contract(target, (await artifact()).abi, runner);
}

async function attach(value) {
  const target = getAddress(value.trim());
  const { runtime, tokenSlots } = await artifact();
  const candidateToken = await (await escrow(reader, target)).stakingToken();
  const goldGoal = await testTokenArtifact();
  if (await reader.getCode(candidateToken) !== goldGoal.runtime) {
    throw new Error('This escrow must use the Gold Goal test token.');
  }
  let expected = runtime;
  for (const { start, length } of tokenSlots) {
    const encodedToken = candidateToken.slice(2).toLowerCase().padStart(length * 2, '0');
    expected = expected.slice(0, start * 2) + encodedToken + expected.slice((start + length) * 2);
  }
  if (await reader.getCode(target) !== '0x' + expected) {
    throw new Error('This address does not match this version of BetOnMe on Arbitrum Sepolia.');
  }
  address = target;
  token = candidateToken;
  save('betonme:gold-goal-contract', address);
  $('claim').hidden = false;
  $('token-explorer').href = explorer + '/address/' + token;
  $('token-explorer').hidden = false;
  $('address').value = address;
  $('explorer').href = explorer + '/address/' + address;
  $('explorer').hidden = false;
  await refresh();
}

function element(tag, text, parent) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

function action(parent, label, callback) {
  const button = element('button', label, parent);
  button.type = 'button';
  button.addEventListener('click', () => run(callback));
}

function render(items, time = 0) {
  const list = $('entries');
  list.replaceChildren();
  if (!items.length) element('p', 'No commitments loaded.', list).className = 'muted';
  for (const item of items) {
    const card = element('article', '', list);
    card.className = 'entry';
    element('h3', item.title ?? 'Commitment #' + item.id, card);
    element('p', item.amount + ' GOLDGOAL · ' + statuses[item.status], card);
    const details = element('details', '', card);
    element('summary', 'On-chain details', details);
    for (const line of [
      'Commitment #' + item.id, 'Participant ' + item.participant, 'Referee ' + item.referee,
      'Beneficiary ' + item.beneficiary, 'Goal digest ' + item.digest,
      'Goal deadline ' + new Date(item.deadline * 1000).toLocaleString(),
      'Review deadline ' + new Date(item.review * 1000).toLocaleString(),
    ]) element('p', line, details);
    if (item.tx) {
      const link = element('a', 'View transaction on Arbiscan', details);
      link.href = explorer + '/tx/' + item.tx;
      link.target = '_blank';
      link.rel = 'noopener';
    }
    if (item.status !== 1) continue;
    const actions = element('div', '', card);
    actions.className = 'actions';
    if (time >= item.review) {
      action(actions, 'Trigger refund', () => settle(item.id, 'refund'));
    } else if (time >= item.deadline && account === item.referee) {
      action(actions, 'Mark achieved', () => settle(item.id, 'resolve', true));
      action(actions, 'Mark failed', () => settle(item.id, 'resolve', false));
    } else {
      element('small', time < item.deadline ? 'Review opens after the goal deadline.' : 'Waiting for the referee.', actions);
    }
    if (account === item.participant && time < item.review) {
      action(actions, 'Send referee 0.001 test ETH', () => fundReferee(item.referee));
    }
  }
}

async function refresh(includeId) {
  if (!address) return render([]);
  const contract = await escrow();
  const known = saved(idsKey(), {});
  const ids = Object.keys(known);
  if (includeId && !ids.includes(includeId)) ids.unshift(includeId);
  const balanceAccount = account;
  const [block, results, balance] = await Promise.all([
    reader.getBlock('latest'),
    Promise.all(ids.map(id => contract.commitments(id))),
    balanceAccount ? new Contract(token, tokenAbi, reader).balanceOf(balanceAccount) : null,
  ]);
  $('token-balance').hidden = balance == null || balanceAccount !== account;
  if (!$('token-balance').hidden) $('token-balance').textContent = 'Wallet balance: ' + formatUnits(balance, 6) + ' GOLDGOAL';
  const items = [];
  for (const [index, commitment] of results.entries()) {
    const id = ids[index];
    if (!commitment.status) {
      if (id === includeId) throw new Error('Commitment #' + id + ' does not exist.');
      continue;
    }
    known[id] ??= {};
    items.push({
      id, ...known[id], status: Number(commitment.status), amount: formatUnits(commitment.amount, 6),
      participant: commitment.participant, referee: commitment.referee, beneficiary: commitment.beneficiary,
      digest: commitment.goalDigest, deadline: Number(commitment.goalDeadline), review: Number(commitment.reviewDeadline),
    });
  }
  save(idsKey(), known);
  render(items.reverse(), block.timestamp);
}

async function fundReferee(referee) {
  const activeSigner = await transactionSigner();
  const payment = {
    from: await activeSigner.getAddress(), to: referee, value: parseUnits('0.001', 18),
  };
  const [gas, fees] = await Promise.all([reader.estimateGas(payment), transactionFees()]);
  message('Confirm the 0.001 test ETH transfer to your referee in MetaMask.');
  const hash = await window.ethereum.request({
    method: 'eth_sendTransaction',
    params: [{
      ...payment, value: toQuantity(payment.value), gas: toQuantity(gas * 130n / 100n),
      maxFeePerGas: toQuantity(fees.maxFeePerGas),
      maxPriorityFeePerGas: toQuantity(fees.maxPriorityFeePerGas),
    }],
  });
  message('Waiting for referee funding confirmation. Transaction ' + hash);
  const receipt = await reader.waitForTransaction(hash, 1, 120000);
  if (receipt?.status !== 1) throw new Error('Referee funding has not confirmed. Check transaction ' + hash);
  message('The referee received 0.001 test ETH. Transaction ' + hash);
}

async function settle(id, method, achieved) {
  const contract = await escrow(await transactionSigner());
  const fees = await transactionFees();
  const tx = await (method === 'refund' ? contract.refund(id, fees) : contract.resolve(id, achieved, fees));
  message('Waiting for settlement confirmation…');
  await tx.wait();
  const known = saved(idsKey(), {});
  known[id] = { ...known[id], tx: tx.hash };
  save(idsKey(), known);
  await refresh();
  message('Settlement confirmed.');
}

function submit(id, operation) {
  $(id).addEventListener('submit', event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    run(() => operation(fields));
  });
}

submit('create', async fields => {
  const title = fields.get('goal').trim();
  const amount = parseUnits(fields.get('amount'), 6);
  if (!title || amount <= 0n) throw new Error('Enter a goal and a positive stake.');
  const activeSigner = await transactionSigner();
  const contract = await escrow(activeSigner);
  const referee = getAddress(fields.get('referee').trim());
  const beneficiary = getAddress(fields.get('beneficiary').trim());
  const deadline = Math.floor(new Date(fields.get('deadline')).getTime() / 1000);
  const review = Math.floor(new Date(fields.get('review')).getTime() / 1000);
  const block = await reader.getBlock('latest');
  if (!(deadline > block.timestamp && review > deadline)) throw new Error('Set a future goal deadline and a later review deadline.');
  if ([ZeroAddress, account].includes(referee) || [ZeroAddress, account, address].includes(beneficiary)) {
    throw new Error('Use a different wallet for the referee and an eligible beneficiary address.');
  }

  const testToken = new Contract(token, tokenAbi, activeSigner);
  if (await testToken.allowance(account, address) < amount) {
    message('Approve the GOLDGOAL stake in your wallet.');
    await (await testToken.approve(address, amount, await transactionFees())).wait();
  }
  const salt = randomBytes(32);
  const digest = solidityPackedKeccak256(['bytes32', 'string'], [salt, title]);
  message('Confirm the commitment transaction in your wallet.');
  const tx = await contract.create(amount, deadline, review, referee, beneficiary, digest, await transactionFees());
  const receipt = await tx.wait();
  const created = receipt.logs.find(log => log.fragment?.name === 'Created' && getAddress(log.address) === address);
  const id = created.args.id.toString();
  const known = saved(idsKey(), {});
  known[id] = { title, tx: tx.hash };
  save(idsKey(), known);
  await refresh();
  message('Commitment #' + id + ' confirmed. Share the contract address and ID with your referee.');
});

submit('attach', () => attach($('address').value));
submit('lookup', fields => refresh(fields.get('id')));
submit('wallet-connect', async fields => {
  const value = fields.get('wallet').trim();
  selectedAccount = value ? getAddress(value) : undefined;
  if (selectedAccount && account !== selectedAccount) updateAccount();
  await signer({ allowPermissionPrompt: true });
  await refresh();
  message('Connected as ' + account);
});
async function deployContract(activeSigner, { abi, bytecode }, args, label) {
  const from = await activeSigner.getAddress();
  const factory = new ContractFactory(abi, bytecode);
  const { data } = await factory.getDeployTransaction(...args);
  const pendingKey = 'betonme:pending-deployment:' + label + ':' + from;
  let hash = saved(pendingKey, '');
  if (!hash) {
    message('Checking the ' + label + ' deployment fee…');
    const [gas, fees] = await Promise.all([
      reader.estimateGas({ from, data }),
      transactionFees(),
    ]);
    message('Confirm the ' + label + ' deployment in MetaMask.');
    hash = await window.ethereum.request({
      method: 'eth_sendTransaction',
      params: [{
        from, data, gas: toQuantity(gas * 130n / 100n),
        maxFeePerGas: toQuantity(fees.maxFeePerGas),
        maxPriorityFeePerGas: toQuantity(fees.maxPriorityFeePerGas),
      }],
    });
    save(pendingKey, hash);
  }
  message('Waiting for ' + label + ' confirmation. Transaction ' + hash);
  const receipt = await reader.waitForTransaction(hash, 1, 120000);
  if (!receipt) throw new Error('Still waiting for ' + label + '. Use the same deploy button to resume.');
  if (receipt.status !== 1 || !receipt.contractAddress) {
    localStorage.removeItem(pendingKey);
    throw new Error(label + ' deployment failed on chain. Transaction ' + hash);
  }
  return { address: receipt.contractAddress, pendingKey };
}

$('deploy').addEventListener('click', () => run(async () => {
  const activeSigner = await transactionSigner();
  const recoveredToken = new URLSearchParams(location.search).get('goldGoal');
  let deployedToken = recoveredToken ? getAddress(recoveredToken) : saved('betonme:deployment-token', '');
  const goldGoal = await testTokenArtifact();
  const tokenMatches = deployedToken && await reader.getCode(deployedToken) === goldGoal.runtime;
  if (recoveredToken && !tokenMatches) {
    throw new Error('The supplied Gold Goal address does not match the project’s token contract.');
  }
  if (recoveredToken) {
    save('betonme:deployment-token', deployedToken);
    localStorage.removeItem('betonme:pending-deployment:Gold Goal:' + await activeSigner.getAddress());
  }
  if (!tokenMatches) {
    const deployment = await deployContract(activeSigner, goldGoal, [], 'Gold Goal');
    deployedToken = deployment.address;
    save('betonme:deployment-token', deployedToken);
    localStorage.removeItem(deployment.pendingKey);
  }
  const deployment = await deployContract(activeSigner, await artifact(), [deployedToken], 'BetOnMe');
  $('address').value = deployment.address;
  await attach(deployment.address);
  localStorage.removeItem(deployment.pendingKey);
  message('Gold Goal and BetOnMe are deployed. Claim tokens before creating a commitment.');
}));

$('claim').addEventListener('click', () => run(async () => {
  const activeSigner = await transactionSigner();
  const { abi } = await testTokenArtifact();
  const goldGoal = new Contract(token, abi, activeSigner);
  if (await goldGoal.claimed(await activeSigner.getAddress())) {
    message('This wallet has already claimed its Gold Goal allocation.');
    return;
  }
  message('Confirm the Gold Goal claim in your wallet.');
  const transaction = await goldGoal.claim(await transactionFees());
  await transaction.wait();
  await refresh();
  message('Claim confirmed. Your wallet received 1,000 GOLDGOAL.');
}));

window.ethereum?.on?.('accountsChanged', accounts => {
  const permitted = accounts.map(getAddress);
  showWalletChoices(permitted);
  const next = selectedAccount ? permitted.find(address => address === selectedAccount) : permitted[0];
  updateAccount(next);
  if (!busy) run(() => refresh());
});
setInterval(() => {
  if (address && !busy) run(() => refresh(), false);
}, 15000);
run(async () => {
  const selectedContract = saved('betonme:gold-goal-contract', deployedEscrow);
  $('address').value = selectedContract;
  await attach(selectedContract);
  window.ethereum?.request({ method: 'eth_accounts' }).then(accounts => showWalletChoices(accounts.map(getAddress))).catch(() => {});
});
