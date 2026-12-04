import { execFile } from "child_process";
import { readFile } from "fs/promises";
import * as vscode from "vscode";

export const configurePrototypeEnvironmentCommand = "extension.configurePrototypeEnvironment";

type Engine = "Docker" | "Podman";

async function probe(
    output: vscode.OutputChannel,
    executable: string,
    args: string[],
): Promise<{ ok: boolean; code?: string | number; detail: string }> {
    output.appendLine(`> ${executable} ${args.join(" ")}`);
    return new Promise(resolve => {
        execFile(executable, args, { timeout: 10000, windowsHide: true }, (error, stdout, stderr) => {
            const detail = [stdout.trim(), stderr.trim(), error?.message].filter(Boolean).join("\n");
            output.appendLine(detail);
            resolve({ ok: !error, code: error?.code ?? undefined, detail });
        });
    });
}

async function checkEngine(output: vscode.OutputChannel, engine: Engine): Promise<string | undefined> {
    const executable = engine.toLowerCase();
    const info = await probe(output, executable, ["info"]);
    if (!info.ok) {
        if (info.code === "ENOENT") {
            return `${engine} was not found. Install it in this environment or add it to PATH.`;
        }
        if (/permission denied|access is denied|access denied/i.test(info.detail)) {
            return `Access to ${engine} was denied. Check your account's permissions or ask your administrator for access.`;
        }
        if (engine === "Docker" && /cannot connect to the docker daemon|is the docker daemon running|docker daemon is not running|error during connect/i.test(info.detail)) {
            return "Docker is unreachable. Start Docker or check that the active Docker context points to a running engine.";
        }
        if (engine === "Podman" && /cannot connect to podman|unable to connect to podman socket/i.test(info.detail)) {
            return "Podman is unreachable. Check the active Podman connection and start its machine if you use one.";
        }
        return `${engine} could not be checked. Open the output for details.`;
    }

    const compose = await probe(output, executable, ["compose", "version"]);
    if (!compose.ok) {
        const setup = engine === "Docker" ? "the Docker Compose plugin" : "a Compose provider for Podman";
        if (/not a docker command|unknown command|failed to look up compose provider|no compose provider/i.test(compose.detail)) {
            return `${engine} responds, but Compose is missing. Install ${setup} in this environment.`;
        }
        return `${engine} responds, but Compose failed. Open the output to check ${setup}.`;
    }
    return undefined;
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

export function registerPrototypeEnvironmentCommand(context: vscode.ExtensionContext): void {
    const output = vscode.window.createOutputChannel("Ampersand Prototype Environment");
    let checking = false;

    async function configure(): Promise<void> {
        if (checking) {
            return;
        }
        checking = true;
        try {
            const environment = await environmentName();
            const result = await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Checking Ampersand prototype environment in ${environment}…`,
            }, async () => {
                output.clear();
                output.appendLine(`Prototype environment: ${environment}`);
                const failures: string[] = [];
                for (const engine of ["Docker", "Podman"] as const) {
                    const failure = await checkEngine(output, engine);
                    if (!failure) {
                        return { engine, failures };
                    }
                    output.appendLine(failure);
                    failures.push(failure);
                }
                return { failures };
            });

            if (result.engine) {
                void vscode.window.showInformationMessage(
                    `Ampersand prototype environment in ${environment} is ready. Using ${result.engine} with Compose.`,
                );
            } else {
                void vscode.window.showWarningMessage(
                    `Ampersand prototype environment in ${environment}. ${result.failures.join(" ")}`,
                    "View Output",
                    "Check Again",
                ).then(action => {
                    if (action === "View Output") {
                        output.show();
                    } else if (action === "Check Again") {
                        void configure();
                    }
                });
            }
        } finally {
            checking = false;
        }
    }

    context.subscriptions.push(output, vscode.commands.registerCommand(
        configurePrototypeEnvironmentCommand, configure,
    ));
}
