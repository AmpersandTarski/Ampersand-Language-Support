// Checks syntaxes/ampersand.tmLanguage.json with the tokenizer that VS Code uses.
//
//   node syntaxes/test/check-grammar.js                 checks the expectations in ampersand.fixture.adl
//   node syntaxes/test/check-grammar.js a.adl b.adl     also reports text without a scope in those scripts
//
// In the fixture, a line `--@ text => scope` expects that the token `text` on the nearest code line above
// has a scope that contains `scope`; `=> !scope` expects that it has not.
// The exit code is 1 if an expectation fails or a script has text without a scope.
const fs = require('fs');
const path = require('path');
const vsctm = require('vscode-textmate');
const oniguruma = require('vscode-oniguruma');

const grammarPath = path.join(__dirname, '..', 'ampersand.tmLanguage.json');
const fixturePath = path.join(__dirname, 'ampersand.fixture.adl');
const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')).buffer;

const registry = new vsctm.Registry({
  onigLib: oniguruma.loadWASM(wasm).then(() => ({
    createOnigScanner: (patterns) => new oniguruma.OnigScanner(patterns),
    createOnigString: (s) => new oniguruma.OnigString(s),
  })),
  loadGrammar: async () => vsctm.parseRawGrammar(fs.readFileSync(grammarPath, 'utf8'), grammarPath),
});

function tokenize(grammar, text) {
  let state = vsctm.INITIAL;
  const tokens = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const result = grammar.tokenizeLine(line, state);
    for (const t of result.tokens) {
      tokens.push({ line: i + 1, text: line.substring(t.startIndex, t.endIndex), scopes: t.scopes });
    }
    state = result.ruleStack;
  });
  return tokens;
}

function checkFixture(grammar) {
  const lines = fs.readFileSync(fixturePath, 'utf8').split('\n');
  const tokens = tokenize(grammar, lines.join('\n'));
  const isExpectation = (l) => /^\s*--@/.test(l);
  const escape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let failed = 0;
  let count = 0;
  lines.forEach((l, i) => {
    const m = l.match(/^\s*--@\s*(.+?)\s*=>\s*(!?)(\S+)\s*$/);
    if (!m) return;
    count++;
    const [, text, negated, scope] = m;
    const asWord = new RegExp(`(^|\\W)${escape(text)}(\\W|$)`);
    let token;
    let codeLine = 0;
    for (let j = i; j >= 1 && !token; j--) {
      if (isExpectation(lines[j - 1])) continue;
      const onLine = tokens.filter((t) => t.line === j);
      token = onLine.find((t) => t.text === text) || onLine.find((t) => asWord.test(t.text));
      codeLine = j;
    }
    const has = token && token.scopes.some((s) => s.includes(scope));
    if (!token || (negated ? has : !has)) {
      failed++;
      console.log(`FAIL ${path.basename(fixturePath)}:${codeLine} ${JSON.stringify(text)} => ${negated}${scope}` +
        `, got: ${token ? token.scopes.slice(1).join(' ') : 'no such token'}`);
    }
  });
  console.log(`${count} expectations, ${failed} failed`);
  return failed;
}

function checkScripts(grammar, files) {
  let unscoped = 0;
  for (const f of files) {
    const tokens = tokenize(grammar, fs.readFileSync(f, 'utf8'));
    for (const t of tokens.filter((t) => t.text.trim() && t.scopes.length === 1)) {
      unscoped++;
      console.log(`UNSCOPED ${f}:${t.line} ${JSON.stringify(t.text)}`);
    }
  }
  console.log(`${files.length} scripts, ${unscoped} tokens without a scope`);
  return unscoped;
}

registry.loadGrammar('source.ampersand').then((grammar) => {
  const problems = checkFixture(grammar) + checkScripts(grammar, process.argv.slice(2));
  process.exit(problems ? 1 : 0);
});
