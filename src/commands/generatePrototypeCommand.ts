import type { ICommand } from "../interfaces/ICommand";
import { stat } from "fs/promises";
import { join } from "path";
import * as vscode from "vscode";
import { terminalUtils } from "../utils";
import type { Engine } from "./configurePrototypeEnvironment";

const composeFiles = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];

async function hasComposeFile(folder: string): Promise<boolean> {
    const matches = await Promise.all(composeFiles.map(async file =>
        (await stat(join(folder, file)).catch(() => undefined))?.isFile(),
    ));
    return matches.some(Boolean);
}

export class generatePrototypeCommand implements ICommand {
    static commandName: string = "extension.generatePrototype";

    constructor(private readonly prepareEnvironment: (onReady: (engine: Engine) => void) => Promise<void>) {}

    async runCommand(): Promise<void> {
        const { activeTextEditor } = vscode.window;
        const folder = (activeTextEditor && vscode.workspace.getWorkspaceFolder(activeTextEditor.document.uri))
            ?? vscode.workspace.workspaceFolders?.[0];
        if (!folder) {
            void vscode.window.showWarningMessage("Open the folder containing your Ampersand prototype before running it.");
            return;
        }

        const workspacePath = folder.uri.fsPath;
        const deployPath = join(workspacePath, "deploy");
        const cwd = !process.env.COMPOSE_FILE && !await hasComposeFile(workspacePath) && await hasComposeFile(deployPath)
            ? deployPath
            : workspacePath;

        await this.prepareEnvironment(engine => {
            const terminal = vscode.window.createTerminal({ name: "Ampersand Prototype", cwd });
            terminal.show();
            terminalUtils.runCommandsInExistingTerminal(terminal, [`${engine.toLowerCase()} compose up -d --build`]);
        });
    }
}
