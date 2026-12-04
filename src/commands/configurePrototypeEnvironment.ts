import { execFile } from "child_process";
import { readFile } from "fs/promises";
import { release } from "os";
import * as vscode from "vscode";

export const configurePrototypeEnvironmentCommand = "extension.configurePrototypeEnvironment";

export type Engine = "Docker" | "Podman";
type Failure = { message: string; repair?: "start" | "compose" };
type RepairOutcome = { completed: boolean; message: string };
type Repair = { kind: NonNullable<Failure["repair"]>; command: string; effect: string };

const permissionDenied = /permission denied|access is denied|access denied/i;
const dockerUnreachable = /cannot connect to the docker daemon|is the docker daemon running|docker daemon is not running|error during connect|dial unix .*connect: (no such file or directory|connection refused)/i;

async function probe(
    output: vscode.OutputChannel,
    executable: string,
    args: string[],
): Promise<{ ok: boolean; code?: string | number; detail: string; stdout: string }> {
    output.appendLine(`> ${executable} ${args.join(" ")}`);
    return new Promise(resolve => {
        execFile(executable, args, { timeout: 10000, windowsHide: true, env: { ...process.env, LC_ALL: "C" } }, (error, stdout, stderr) => {
            const detail = [stdout.trim(), stderr.trim(), error?.message].filter(Boolean).join("\n");
            output.appendLine(detail);
            resolve({ ok: !error, code: error?.code ?? undefined, detail, stdout: stdout.trim() });
        });
    });
}

async function checkEngine(output: vscode.OutputChannel, engine: Engine): Promise<Failure | undefined> {
    const executable = engine.toLowerCase();
    const info = await probe(output, executable, ["info"]);
    if (!info.ok) {
        if (info.code === "ENOENT") {
            return { message: `${engine} was not found. Install it in this environment or add it to PATH.` };
        }
        if (permissionDenied.test(info.detail)) {
            return {
                message: `Access to ${engine} was denied. Check access to the engine socket from this VS Code environment or ask your administrator to grant access.`,
            };
        }
        if (engine === "Docker" && dockerUnreachable.test(info.detail)) {
            return {
                message: "Docker is unreachable. Check that the active Docker context points to a running engine.",
                repair: "start",
            };
        }
        if (engine === "Podman" && /cannot connect to podman|unable to connect to podman socket/i.test(info.detail)) {
            return { message: "Podman is unreachable. Check the active Podman connection and start its machine if you use one." };
        }
        return { message: `${engine} could not be checked. Open the output for details.` };
    }

    const compose = await probe(output, executable, ["compose", "version"]);
    if (compose.ok) {
        return undefined;
    }
    const setup = engine === "Docker" ? "the Docker Compose plugin" : "a Compose provider for Podman";
    if (permissionDenied.test(compose.detail)) {
        return { message: `Access to ${engine} Compose was denied. Check the provider's permissions or ask your administrator.` };
    }
    if (/not a docker command|unknown command|failed to look up compose provider|no compose provider/i.test(compose.detail)) {
        return {
            message: `${engine} responds, but Compose is missing. Install ${setup} in this environment.`,
            repair: engine === "Docker" ? "compose" : undefined,
        };
    }
    return { message: `${engine} responds, but Compose failed. Open the output to check ${setup}.` };
}

async function findRepair(output: vscode.OutputChannel, kind: Repair["kind"]): Promise<Repair | undefined> {
    if (process.platform !== "linux" || !/microsoft.*wsl2/i.test(release())) {
        return;
    }
    const osRelease = await readFile("/etc/os-release", "utf8").catch(() => "");
    if (!/^ID="?ubuntu"?$/m.test(osRelease) || !/^VERSION_ID="?24\.04"?$/m.test(osRelease)) {
        return;
    }

    if (kind === "start") {
        if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT) {
            return;
        }
        const endpoint = await probe(output, "docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]);
        if (!endpoint.ok || endpoint.stdout !== "unix:///var/run/docker.sock") {
            return;
        }
        const unit = await probe(output, "/usr/bin/systemctl", [
            "show", "docker.service", "--property=LoadState,ActiveState,FragmentPath",
        ]);
        const properties = unit.stdout.split(/\r?\n/);
        if (unit.ok && properties.includes("LoadState=loaded") && properties.includes("ActiveState=inactive")
            && properties.some(property => /^FragmentPath=\/.+/.test(property))) {
            return {
                kind,
                command: "/usr/bin/sudo /usr/bin/systemctl start docker.service",
                effect: "Start the installed Docker service in this WSL distribution. Administrator privileges are required.",
            };
        }
        return;
    }

    const cli = await probe(output, "/usr/bin/which", ["docker"]);
    if (!cli.ok || cli.stdout !== "/usr/bin/docker") {
        return;
    }
    const owner = await probe(output, "/usr/bin/dpkg-query", ["-S", cli.stdout]);
    if (!owner.ok) {
        return;
    }
    const packageOwner = /^(docker\.io|docker-ce-cli)(?::[a-z0-9-]+)?: \/usr\/bin\/docker$/.exec(owner.stdout)?.[1];
    if (!packageOwner) {
        return;
    }
    const plugin = packageOwner === "docker.io" ? "docker-compose-v2" : "docker-compose-plugin";
    const args = ["--no-remove", "--no-install-recommends", "install", plugin];
    const plan = await probe(output, "/usr/bin/apt-get", ["--simulate", ...args]);
    const changes = plan.stdout.split(/\r?\n/).filter(line => /^(Inst|Remv|Purg) /.test(line));
    // A new installation has no old version in brackets. Require exactly one package change.
    const configured = plan.stdout.split(/\r?\n/).filter(line => line.startsWith("Conf "));
    if (plan.ok && changes.length === 1 && changes[0].startsWith(`Inst ${plugin} (`)
        && configured.every(line => line.startsWith(`Conf ${plugin} (`))) {
        return {
            kind,
            command: `/usr/bin/sudo /usr/bin/apt-get ${args.join(" ")}`,
            effect: `Install ${plugin} from the configured APT repositories. Administrator privileges are required.`,
        };
    }
}

function runRepairInTerminal(command: string): Promise<RepairOutcome> {
    return new Promise(resolve => {
        const terminal = vscode.window.createTerminal({
            name: "Ampersand Docker Setup",
            shellPath: "/bin/bash",
            cwd: "/",
            isTransient: true,
        });
        let execution: vscode.TerminalShellExecution | undefined;
        const subscriptions: vscode.Disposable[] = [];
        const timeout = setTimeout(() => {
            finish("Terminal shell integration did not become available. Enable it or run the approved command manually.");
        }, 10000);

        function finish(message: string, completed = false): void {
            clearTimeout(timeout);
            subscriptions.forEach(subscription => subscription.dispose());
            resolve({ completed, message });
        }

        function execute(integration: vscode.TerminalShellIntegration): void {
            if (execution) {
                return;
            }
            clearTimeout(timeout);
            try {
                execution = integration.executeCommand(command);
            } catch {
                finish("The terminal could not run the approved command.");
            }
        }

        subscriptions.push(
            vscode.window.onDidEndTerminalShellExecution(event => {
                if (event.terminal !== terminal || event.execution !== execution) {
                    return;
                }
                if (event.exitCode === 0) {
                    finish("The setup command completed.", true);
                } else if (event.exitCode === 130) {
                    finish("The setup command was cancelled.");
                } else if (event.exitCode === undefined) {
                    finish("The setup command ended without a confirmed exit code. See the Ampersand Docker Setup terminal.");
                } else {
                    finish(`The setup command failed (exit code ${event.exitCode}). See the Ampersand Docker Setup terminal.`);
                }
            }),
            vscode.window.onDidCloseTerminal(closed => {
                if (closed === terminal) {
                    finish("The setup terminal was closed before completion.");
                }
            }),
            vscode.window.onDidChangeTerminalShellIntegration(event => {
                if (event.terminal === terminal) {
                    execute(event.shellIntegration);
                }
            }),
        );
        terminal.show();
        if (terminal.shellIntegration) {
            execute(terminal.shellIntegration);
        }
    });
}

async function environmentName(): Promise<string> {
    const remote = vscode.env.remoteName;
    let host: string = process.platform;
    if (process.platform === "linux") {
        const release = await readFile("/etc/os-release", "utf8").catch(() => "");
        host = /^PRETTY_NAME="?([^"\r\n]+)"?$/m.exec(release)?.[1] ?? "Linux";
    } else if (process.platform === "win32") {
        host = "Windows";
    } else if (process.platform === "darwin") {
        host = "macOS";
    }
    return remote ? `${host} (${remote === "wsl" ? "WSL" : remote})` : host;
}

type PrototypeContinuation = (engine: Engine) => void;

export function registerPrototypeEnvironmentCommand(
    context: vscode.ExtensionContext,
): (onReady: PrototypeContinuation) => Promise<void> {
    const output = vscode.window.createOutputChannel("Ampersand Prototype Environment");
    let checking = false;

    async function configure(onReady?: PrototypeContinuation): Promise<void> {
        if (checking) {
            return;
        }
        checking = true;
        try {
            const environment = await environmentName();
            output.clear();
            output.appendLine(`Prototype environment: ${environment}`);
            const attempted = new Set<Repair["kind"]>();
            let setup: RepairOutcome | undefined;
            const diagnose = () => vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Checking Ampersand prototype environment in ${environment}…`,
            }, async () => {
                const failures: string[] = [];
                let kind: Failure["repair"];
                for (const engine of ["Docker", "Podman"] as const) {
                    const failure = await checkEngine(output, engine);
                    if (!failure) {
                        return { engine, failures };
                    }
                    output.appendLine(failure.message);
                    failures.push(failure.message);
                    kind ??= failure.repair;
                }
                if (!kind || attempted.has(kind) || setup?.completed === false) {
                    return { failures };
                }
                const repair = await findRepair(output, kind);
                if (!repair) {
                    output.appendLine("Could not verify an automatic Docker setup action for this environment.");
                }
                return { failures, repair };
            });
            let result = await diagnose();
            while (result.repair) {
                const repair = result.repair;
                const answer = await vscode.window.showWarningMessage(
                    repair.effect, { modal: true, detail: repair.command }, "Run Command", "Skip",
                );
                if (answer !== "Run Command") {
                    output.appendLine("The Docker setup command was declined.");
                    break;
                }
                attempted.add(repair.kind);
                output.appendLine(`> ${repair.command}`);
                try {
                    setup = await runRepairInTerminal(repair.command);
                } catch {
                    setup = { completed: false, message: "The setup terminal could not be opened." };
                }
                output.appendLine(setup.message);
                output.appendLine("Checking the prototype environment again…");
                result = await diagnose();
            }

            if (result.engine && onReady) {
                onReady(result.engine);
            } else if (result.engine) {
                void vscode.window.showInformationMessage(
                    `Ampersand prototype environment in ${environment} is ready. Using ${result.engine} with Compose.`,
                );
            } else {
                void vscode.window.showWarningMessage(
                    `Ampersand prototype environment in ${environment}. ${[setup?.message, ...result.failures].filter(Boolean).join(" ")}`,
                    "View Output",
                    "Check Again",
                ).then(action => {
                    if (action === "View Output") {
                        output.show();
                    } else if (action === "Check Again") {
                        void configure(onReady);
                    }
                });
            }
        } finally {
            checking = false;
        }
    }

    context.subscriptions.push(output, vscode.commands.registerCommand(
        configurePrototypeEnvironmentCommand, () => configure(),
    ));
    return configure;
}
