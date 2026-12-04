const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const { runInNewContext } = require("node:vm");

// Load the compiled command with all host I/O replaced. No terminal or child process is started.
const compiled = readFileSync(resolve(__dirname, "../out/src/commands/configurePrototypeEnvironment.js"), "utf8");
const compiledRun = readFileSync(resolve(__dirname, "../out/src/commands/generatePrototypeCommand.js"), "utf8");
const stopped = "LoadState=loaded\nActiveState=inactive\nFragmentPath=/usr/lib/systemd/system/docker.service";
const unavailable = "Cannot connect to the Docker daemon at unix:///var/run/docker.sock";
const start = "/usr/bin/sudo /usr/bin/systemctl start docker.service";
const install = plugin => `/usr/bin/sudo /usr/bin/apt-get --no-remove --no-install-recommends install ${plugin}`;

async function simulate({
    docker = false, compose = false, podman = false, owner = "docker.io", answer = "Run Command",
    outcome = 0, unit = stopped, endpoint = "unix:///var/run/docker.sock", infoError = unavailable,
    extraAptChanges = "", aptUnavailable = false, overrides = {}, osVersion = "24.04",
    runPrototype = false, composeFiles = [], retry = false,
} = {}) {
    const calls = [];
    const commands = [];
    const prompts = [];
    const messages = [];
    const output = [];
    const launches = [];
    const events = new EventEmitter();
    const event = name => listener => {
        events.on(name, listener);
        return { dispose: () => events.off(name, listener) };
    };
    let command;
    const terminal = {
        show() { queueMicrotask(() => events.emit("integration", { terminal, shellIntegration: integration })); },
    };
    const integration = {
        executeCommand(text) {
            assert.equal(text, prompts.at(-1));
            const execution = {};
            commands.push(text);
            if (outcome === 0) {
                if (text === start) {
                    docker = true;
                } else {
                    compose = true;
                }
            }
            queueMicrotask(() => {
                if (outcome === "close") {
                    events.emit("close", terminal);
                } else {
                    events.emit("end", { terminal, execution, exitCode: outcome });
                }
            });
            return execution;
        },
    };
    const vscode = {
        env: { remoteName: "wsl" },
        workspace: { workspaceFolders: [{ uri: { fsPath: "/workspace" } }] },
        ProgressLocation: { Notification: 15 },
        commands: { registerCommand(name, callback) { command = callback; } },
        window: {
            createOutputChannel: () => ({ appendLine: line => output.push(line), clear() {} }),
            withProgress: (options, task) => task(),
            showInformationMessage: async message => { messages.push(message); },
            async showWarningMessage(message, options) {
                if (options?.modal) {
                    prompts.push(options.detail);
                    return answer ?? undefined;
                }
                messages.push(message);
                if (retry) {
                    retry = false;
                    docker = true;
                    compose = true;
                    return "Check Again";
                }
            },
            createTerminal(options) {
                if (options.name === "Ampersand Prototype") {
                    return { show() {}, sendText: text => launches.push({ cwd: options.cwd, text }) };
                }
                assert.equal(options.shellPath, "/bin/bash");
                return terminal;
            },
            onDidEndTerminalShellExecution: event("end"),
            onDidChangeTerminalShellIntegration: event("integration"),
            onDidCloseTerminal: event("close"),
        },
    };
    const mocks = {
        vscode,
        os: { release: () => "6.18.58.1-microsoft-standard-WSL2" },
        "fs/promises": { readFile: async () => `ID=ubuntu\nVERSION_ID="${osVersion}"\nPRETTY_NAME="Ubuntu 24.04"` },
        child_process: {
            execFile(executable, args, options, callback) {
                const invocation = [executable, ...args].join(" ");
                calls.push(invocation);
                const fail = detail => callback({ code: 1 }, "", detail);
                const pass = value => callback(null, value, "");
                switch (invocation) {
                    case "docker info": return docker ? pass("") : fail(infoError);
                    case "docker compose version": return compose ? pass("Compose v2") : fail("'compose' is not a docker command");
                    case "podman info": return podman ? pass("") : callback({ code: "ENOENT" }, "", "");
                    case "podman compose version": return pass("Compose v2");
                    case "docker context inspect --format {{.Endpoints.docker.Host}}": return pass(endpoint);
                    case "/usr/bin/systemctl show docker.service --property=LoadState,ActiveState,FragmentPath": return pass(unit);
                    case "/usr/bin/which docker": return pass("/usr/bin/docker");
                    case "/usr/bin/dpkg-query -S /usr/bin/docker": return pass(`${owner}: /usr/bin/docker`);
                    default:
                        assert.match(invocation, /^\/usr\/bin\/apt-get --simulate --no-remove --no-install-recommends install docker-compose-(v2|plugin)$/);
                        return aptUnavailable ? fail("Unable to locate package")
                            : pass(`Inst ${args.at(-1)} (2.40)\n${extraAptChanges}`);
                }
            },
        },
    };
    const commandModule = {};
    runInNewContext(compiled, {
        exports: commandModule,
        require: name => {
            assert.ok(Object.hasOwn(mocks, name), `Unexpected module ${name}`);
            return mocks[name];
        },
        process: { platform: "linux", env: overrides },
        setTimeout,
        clearTimeout,
    });
    const prepare = commandModule.registerPrototypeEnvironmentCommand({ subscriptions: [] });
    if (runPrototype) {
        const runModule = {};
        runInNewContext(compiledRun, {
            exports: runModule,
            require: name => {
                if (name === "fs/promises") {
                    return { stat: async file => ({ isFile: () => composeFiles.includes(file) }) };
                }
                if (name === "../utils") {
                    return { terminalUtils: { runCommandsInExistingTerminal: (term, texts) => {
                        texts.forEach(text => term.sendText(text));
                    } } };
                }
                assert.ok(name === "path" || name === "vscode", `Unexpected module ${name}`);
                return name === "vscode" ? vscode : require(name);
            },
            process: { env: overrides },
        });
        await new runModule.generatePrototypeCommand(prepare).runCommand();
    } else {
        await command();
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events.eventNames(), []);
    return { calls, commands, prompts, messages, output, launches };
}

test("starts an installed, inactive local Docker service after approval and diagnoses again", async () => {
    const result = await simulate({ compose: true });
    assert.deepEqual(result.commands, [start]);
    assert.equal(result.calls.filter(call => call === "docker info").length, 2);
    assert.match(result.messages.at(-1), /Using Docker with Compose/);
});

for (const [owner, plugin] of [["docker.io", "docker-compose-v2"], ["docker-ce-cli", "docker-compose-plugin"]]) {
    test(`installs the matching Compose package for ${owner} after approval`, async () => {
        const result = await simulate({ docker: true, owner });
        assert.deepEqual(result.commands, [install(plugin)]);
        assert.equal(result.calls.filter(call => call === "docker compose version").length, 2);
        assert.match(result.messages.at(-1), /Using Docker with Compose/);
    });
}

test("asks for separate consent if the diagnosis after starting Docker finds missing Compose", async () => {
    const result = await simulate();
    assert.deepEqual(result.prompts, [start, install("docker-compose-v2")]);
    assert.deepEqual(result.commands, result.prompts);
    assert.equal(result.calls.filter(call => call === "docker info").length, 3);
});

for (const scenario of [{ options: { compose: true }, command: start },
    { options: { docker: true }, command: install("docker-compose-v2") }]) {
    for (const [label, answer] of [["declining", "Skip"], ["closing consent", undefined]]) {
        test(`${label} does not run ${scenario.command}`, async () => {
            // In the mock, null represents dismissing a dialog without using a button.
            const result = await simulate({ ...scenario.options, answer: answer ?? null });
            assert.deepEqual(result.prompts, [scenario.command]);
            assert.deepEqual(result.commands, []);
            assert.equal(result.calls.filter(call => call === "docker info").length, 1);
        });
    }

    for (const [outcome, message] of [
        ["close", /closed before completion/], [130, /cancelled/], [1, /failed \(exit code 1\)/],
    ]) {
        test(`terminal outcome ${outcome} rechecks without retrying ${scenario.command}`, async () => {
            const result = await simulate({ ...scenario.options, outcome });
            assert.deepEqual(result.commands, [scenario.command]);
            assert.deepEqual(result.prompts, [scenario.command]);
            assert.equal(result.calls.filter(call => call === "docker info").length, 2);
            assert.match(result.messages.at(-1), message);
        });
    }
}

test("describes denied Docker access and still checks Podman", async () => {
    const result = await simulate({ infoError: `${unavailable}: permission denied` });
    assert.deepEqual(result.calls, ["docker info", "podman info"]);
    assert.deepEqual(result.prompts, []);
    assert.match(result.messages.at(-1), /Access to Docker was denied.*engine socket/);
});

test("uses a working Podman fallback without offering Docker repair", async () => {
    const result = await simulate({ podman: true });
    assert.deepEqual(result.prompts, []);
    assert.match(result.messages.at(-1), /Using Podman with Compose/);
});

for (const [label, options] of [
    ["healthy Docker", { docker: true, compose: true }],
    ["an unloaded service", { unit: "LoadState=not-found\nActiveState=inactive" }],
    ["an active service", { unit: stopped.replace("inactive", "active") }],
    ["a remote Docker context", { endpoint: "ssh://example.invalid" }],
    ["an overridden Docker endpoint", { overrides: { DOCKER_HOST: "ssh://example.invalid" } }],
    ["an unsupported OS version", { osVersion: "22.04" }],
    ["an unknown Docker package", { docker: true, owner: "unknown" }],
    ["an unavailable Compose package", { docker: true, aptUnavailable: true }],
    ["an installation that would change additional packages", { docker: true, extraAptChanges: "Inst docker.io [1] (2)" }],
]) {
    test(`offers no repair for ${label}`, async () => {
        const result = await simulate(options);
        assert.deepEqual(result.prompts, []);
        assert.deepEqual(result.commands, []);
    });
}

test("Run Prototype uses healthy Docker without a setup prompt and prefers root Compose files", async () => {
    const result = await simulate({
        runPrototype: true, docker: true, compose: true,
        composeFiles: ["/workspace/compose.yaml", "/workspace/deploy/compose.yaml"],
    });
    assert.deepEqual(result.prompts, []);
    assert.deepEqual(result.messages, []);
    assert.deepEqual(result.launches, [{ cwd: "/workspace", text: "docker compose up -d --build" }]);
});

test("Run Prototype selects Podman and starts the generated deploy project", async () => {
    const result = await simulate({
        runPrototype: true, podman: true, composeFiles: ["/workspace/deploy/docker-compose.yml"],
    });
    assert.deepEqual(result.prompts, []);
    assert.deepEqual(result.launches, [{ cwd: "/workspace/deploy", text: "podman compose up -d --build" }]);
});

test("Run Prototype continues once after Docker and Compose recovery", async () => {
    const result = await simulate({ runPrototype: true });
    assert.deepEqual(result.commands, [start, install("docker-compose-v2")]);
    assert.deepEqual(result.launches, [{ cwd: "/workspace", text: "docker compose up -d --build" }]);
    assert.ok(result.output.lastIndexOf("> docker compose version") > result.output.indexOf(`> ${install("docker-compose-v2")}`));
});

for (const [label, options] of [
    ["refusal", { answer: "Skip" }],
    ["cancellation", { outcome: 130 }],
    ["failure", { outcome: 1 }],
]) {
    test(`Run Prototype does not launch after setup ${label}`, async () => {
        const result = await simulate({ runPrototype: true, ...options });
        assert.deepEqual(result.launches, []);
    });
}

test("Check Again resumes the original Run Prototype request when the environment becomes ready", async () => {
    const result = await simulate({ runPrototype: true, answer: "Skip", retry: true });
    assert.deepEqual(result.commands, []);
    assert.deepEqual(result.launches, [{ cwd: "/workspace", text: "docker compose up -d --build" }]);
});
