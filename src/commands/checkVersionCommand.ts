import type { ICommand } from "../interfaces/ICommand";
import * as vscode from 'vscode';
import { ampersandVersionChecker } from '../ampersand';

export class checkVersionCommand implements ICommand {
    static commandName: string = "extension.checkVersion";

    async runCommand(): Promise<void> {
        const version = await ampersandVersionChecker.getVersion();
        if (version !== undefined) {
            vscode.window.setStatusBarMessage("Your current Ampersand version is " + version, 10000);
        }
    }
}
