import {
  BrowserProvider, JsonRpcProvider, Contract, formatUnits, getAddress,
  parseUnits, randomBytes, solidityPackedKeccak256, toQuantity, ZeroAddress,
} from './ethers.min.js';

const $ = id => document.getElementById(id);
const rpc = 'https://sepolia-rollup.arbitrum.io/rpc';
const chainId = '0x66eee';
const explorer = 'https://sepolia.arbiscan.io';
let address = '0xE19f6c5a0024B167E00A7e426b7af2eEDAc08cDD';
const token = '0x3d8C53E8E13B964adf3C19720373378e68F73A94';
let deploymentBlock = 0x13fd7835;
const testTokenArtifact = () => fetch('./token.json').then(response => response.json());
const reader = new JsonRpcProvider(rpc, 421614, { staticNetwork: true, batchMaxCount: 10 });
const artifact = () => fetch(sponsored ? './sponsored-contract.json' : './contract.json').then(response => response.json());
let sponsored = false;
let settlementFee;

async function relayRequest(path, body) {
  const options = body && {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
  };
  const response = await fetch('/api/' + path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'The relay could not process this request.');
  return result;
}

async function configureSponsorship() {
  if (location.origin !== 'http://127.0.0.1:8790') return;
  const config = await relayRequest('sponsorship');
  const status = $('sponsorship-status');
  status.hidden = false;
  if (config.enabled) {
    address = getAddress(config.address);
    deploymentBlock = config.block;
    sponsored = true;
    $('contract-link').href = explorer + '/address/' + address;
    status.textContent = 'Sponsored settlements enabled';
    $('review-instructions').textContent = 'Sign the verdict with your referee wallet. BetOnMe pays for submission.';
  } else {
    status.textContent = 'Sponsored contract awaiting deployment';
  }
}

const startup = configureSponsorship();
const tokenAbi = [
  'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function claimed(address) view returns (bool)',
];
const saved = (key, fallback) => JSON.parse(localStorage.getItem(key) ?? JSON.stringify(fallback));
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const idsKey = () => 'betonme:ids:' + address;
const statuses = ['Missing', 'Active', 'Achieved · stake returned', 'Failed · sent to beneficiary', 'Timed out · stake returned'];

let busy = false;
let account;
let selectedAccount;
let view = 'choose';
let focusedCommitment;
const histories = new Map();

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
    await startup;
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
  const normalized = next && getAddress(next);
  if (account !== normalized) {
    focusedCommitment = undefined;
    switchView('choose');
  }
  account = normalized;
  $('workspace').hidden = !account;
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

async function escrow(runner = reader) {
  return new Contract(address, (await artifact()).abi, runner);
}

function switchView(next) {
  view = next;
  $('claim-panel').hidden = true;
  $('settlement-cost').hidden = true;
  for (const name of ['choose', 'create', 'review', 'dashboard']) {
    $(name + '-view').hidden = name !== next;
  }
  for (const button of document.querySelectorAll('[data-view]')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === next));
  }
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

function render(list, items, time, emptyMessage) {
  list.replaceChildren();
  if (!items.length) element('p', emptyMessage, list).className = 'muted';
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
    for (const [label, hash] of [
      ['Creation transaction on Arbiscan', item.creationTx],
      ['Settlement transaction on Arbiscan', item.settlementTx],
    ]) {
      if (!hash) continue;
      const link = element('a', label, details);
      link.href = explorer + '/tx/' + hash;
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
    if (!sponsored && account === item.participant && time < item.review) {
      action(actions, 'Send referee 0.001 test ETH', () => fundReferee(item.referee));
    }
  }
}

async function readHistory(contract, wallet, through) {
  let history = histories.get(wallet);
  if (!history) {
    history = { through: deploymentBlock - 1, created: new Map(), reviewed: new Map(), settled: new Map() };
    histories.set(wallet, history);
  }
  for (let from = history.through + 1; from <= through;) {
    const to = Math.min(from + 49_999, through);
    const [created, reviewed, settled] = await Promise.all([
      contract.queryFilter(contract.filters.Created(null, wallet), from, to),
      contract.queryFilter(contract.filters.Created(null, null, wallet), from, to),
      contract.queryFilter(contract.filters.Settled(), from, to),
    ]);
    for (const [events, records] of [[created, history.created], [reviewed, history.reviewed]]) {
      for (const event of events) records.set(event.args.id.toString(), event.transactionHash);
    }
    for (const event of settled) {
      const id = event.args.id.toString();
      if (history.created.has(id) || history.reviewed.has(id)) history.settled.set(id, event.transactionHash);
    }
    history.through = to;
    from = to + 1;
  }
  return history;
}

async function refresh() {
  const wallet = account;
  if (!wallet) return;
  const goldGoal = new Contract(token, tokenAbi, reader);
  const [block, balance, contract, claimed] = await Promise.all([
    reader.getBlock('latest'),
    goldGoal.balanceOf(wallet),
    escrow(),
    view === 'create' ? goldGoal.claimed(wallet) : true,
  ]);
  if (account !== wallet) return;
  $('token-balance').hidden = false;
  $('claim-panel').hidden = view !== 'create' || claimed;
  if (sponsored && view === 'create' && $('settlement-cost').hidden) {
    settlementFee = BigInt((await relayRequest('quote')).settlementFee);
    $('settlement-cost').textContent = 'Prepaid settlement fee: ' + formatUnits(settlementFee, 18) +
      ' test ETH. Your wallet shows the separate gas for approval and creation.';
    $('settlement-cost').hidden = false;
  }
  $('token-balance').textContent = 'Wallet balance: ' + formatUnits(balance, 6) + ' GOLDGOAL';
  if (view !== 'review' && view !== 'dashboard') return;

  const history = await readHistory(contract, wallet, block.number);
  const ids = new Set(view === 'review' ? history.reviewed.keys() : [...history.created.keys(), ...history.reviewed.keys()]);
  if (focusedCommitment && view === 'review') ids.add(focusedCommitment);
  const known = saved(idsKey(), {});
  const items = await Promise.all([...ids].reverse().map(async id => {
    const item = await contract.commitments(id, { blockTag: block.number });
    return {
      id, title: known[id]?.title, status: Number(item.status), amount: formatUnits(item.amount, 6),
      participant: item.participant, referee: item.referee, beneficiary: item.beneficiary,
      digest: item.goalDigest, deadline: Number(item.goalDeadline), review: Number(item.reviewDeadline),
      creationTx: history.created.get(id) ?? history.reviewed.get(id),
      settlementTx: history.settled.get(id),
    };
  }));
  if (account !== wallet) return;
  if (view === 'review') {
    const visible = items.filter(item => item.referee === wallet &&
      (focusedCommitment ? item.id === focusedCommitment : item.status === 1));
    const empty = focusedCommitment
      ? 'No commitment with that ID is assigned to this wallet.'
      : 'No active commitments assigned to this wallet.';
    render($('review-entries'), visible, block.timestamp, empty);
  } else if (view === 'dashboard') {
    render($('created-entries'), items.filter(item => item.participant === wallet), block.timestamp, 'You have not created any commitments.');
    render($('referee-entries'), items.filter(item => item.referee === wallet), block.timestamp, 'You have not been assigned as a referee.');
  }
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
  if (sponsored) {
    let submission;
    if (method === 'refund') {
      submission = await relayRequest('refund', {id});
    } else {
      const activeSigner = await signer();
      const contract = await escrow();
      const commitment = await contract.commitments(id);
      if (commitment.referee !== await activeSigner.getAddress()) throw new Error('Connect the designated referee wallet.');
      message('Sign the verdict in MetaMask. This signature does not use gas.');
      const signature = await activeSigner.signTypedData(
        {name: 'BetOnMe', version: '2', chainId: 421614, verifyingContract: address},
        {Verdict: [{name: 'commitmentId', type: 'uint256'}, {name: 'achieved', type: 'bool'}]},
        {commitmentId: id, achieved},
      );
      submission = await relayRequest('verdict', {id, achieved, signature});
    }
    message('Waiting for sponsored settlement. Transaction ' + submission.hash);
    const receipt = await reader.waitForTransaction(submission.hash, 1, 120000);
    if (receipt?.status !== 1) throw new Error('Settlement did not confirm. Check transaction ' + submission.hash);
  } else {
    const contract = await escrow(await transactionSigner());
    const fees = await transactionFees();
    const tx = await (method === 'refund' ? contract.refund(id, fees) : contract.resolve(id, achieved, fees));
    message('Waiting for settlement confirmation…');
    await tx.wait();
  }
  switchView('dashboard');
  message('Settlement confirmed.');
  await refresh();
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

  const participant = await activeSigner.getAddress();
  const testToken = new Contract(token, tokenAbi, activeSigner);
  const balance = await testToken.balanceOf(participant);
  if (balance < amount) {
    throw new Error('Insufficient GOLDGOAL. This wallet has ' + formatUnits(balance, 6) +
      ' GOLDGOAL. Claim tokens or enter a smaller stake.');
  }
  if (await testToken.allowance(participant, address) < amount) {
    message('Approve the GOLDGOAL stake in your wallet.');
    await (await testToken.approve(address, amount, await transactionFees())).wait();
  }
  const salt = randomBytes(32);
  const digest = solidityPackedKeccak256(['bytes32', 'string'], [salt, title]);
  message('Confirm the commitment transaction in your wallet.');
  const fees = await transactionFees();
  if (sponsored && settlementFee === undefined) throw new Error('The settlement fee is unavailable. Reopen the create view.');
  const tx = await contract.create(amount, deadline, review, referee, beneficiary, digest,
    sponsored ? {...fees, value: settlementFee} : fees);
  const receipt = await tx.wait();
  const created = receipt.logs.find(log => log.fragment?.name === 'Created' && getAddress(log.address) === address);
  const id = created.args.id.toString();
  const known = saved(idsKey(), {});
  known[id] = { title, tx: tx.hash };
  save(idsKey(), known);
  switchView('dashboard');
  message('Commitment #' + id + ' confirmed. Share this ID with your referee.');
  $('create').reset();
  await refresh();
});

submit('lookup', async fields => {
  focusedCommitment = BigInt(fields.get('id')).toString();
  await refresh();
});
for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => run(async () => {
    focusedCommitment = undefined;
    $('lookup').reset();
    switchView(button.dataset.view);
    await refresh();
  }));
}
submit('wallet-connect', async fields => {
  const value = fields.get('wallet').trim();
  selectedAccount = value ? getAddress(value) : undefined;
  if (selectedAccount && account !== selectedAccount) updateAccount();
  await signer({ allowPermissionPrompt: true });
  await refresh();
  message('Connected as ' + account);
});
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
window.ethereum?.request({ method: 'eth_accounts' })
  .then(accounts => showWalletChoices(accounts.map(getAddress)))
  .catch(() => {});
