import { execFile } from "child_process";
import * as vscode from "vscode";
import { constants } from "../constants";

export class ampersandVersionChecker {
    static getVersion(): Promise<string | undefined> {
        return new Promise(resolve => {
            execFile(constants.extension.generatorName, ["--version"], {
                timeout: 10000,
                windowsHide: true,
            }, (error, stdout) => {
                if (!error) {
                    resolve(stdout.trim());
                    return;
                }

                const remote = vscode.env.remoteName;
                const environment = remote === "wsl" ? "WSL" : remote ?? "your local environment";
                if (error.code === "ENOENT") {
                    const instructions = "Installation Instructions";
                    void vscode.window.showWarningMessage(
                        `The Ampersand compiler was not found in ${environment}. Install it there or add ampersand to the PATH used by VS Code.`,
                        instructions,
                    ).then(choice => {
                        if (choice === instructions) {
                            return vscode.env.openExternal(vscode.Uri.parse(
                                "https://ampersandtarski.github.io/ampersand/the-tools-we-use/building/automated-builds#manual-builds",
                            ));
                        }
                    });
                } else {
                    void vscode.window.showErrorMessage(
                        `Could not run the Ampersand compiler in ${environment}. ${error.message}`,
                    );
                }
                resolve(undefined);
            });
        });
    }
}
