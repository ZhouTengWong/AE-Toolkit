// Evaluate an expression inside a CEP page via remote debugging (.debug file).
// Usage: node scripts/cdp-eval.mjs <port> "<expr>"
const [port, expr] = process.argv.slice(2);
const list = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
const ws = new WebSocket(list[0].webSocketDebuggerUrl);
const logs = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === 'Runtime.consoleAPICalled') logs.push(d.params.args.map(a => a.value ?? a.description).join(' ')); if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + JSON.stringify(d.params.exceptionDetails).slice(0, 500)); if (d.id === 2) { console.log(JSON.stringify(d.result, null, 1).slice(0, 3000)); console.log('LOGS', logs.join('\n')); process.exit(0); } };
ws.onopen = () => { ws.send(JSON.stringify({ id: 1, method: 'Runtime.enable' })); setTimeout(() => ws.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })), 800); };
setTimeout(() => { console.log('timeout', logs); process.exit(1); }, 8000);
