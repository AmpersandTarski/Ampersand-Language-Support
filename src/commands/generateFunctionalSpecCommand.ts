import type { ICommand } from "../interfaces/ICommand";
import { extensionSettings, fileUtils, terminalUtils } from '../utils';
import { terminalBuilder } from '../builders';
import { ampersandVersionChecker } from "../ampersand";

export class generateFunctionalSpecCommand implements ICommand {
    static commandName: string = "extension.generateFunctionalSpec";

    private builder: terminalBuilder = new terminalBuilder();

    async runCommand(): Promise<void> {
        if (extensionSettings.rootScriptName === undefined) {
            console.error("Main script not set in settings");
            return
        };
        console.info("Script setting: " + extensionSettings.rootScriptName);

        if (extensionSettings.rootScriptFolder === undefined) {
            console.error("Folder not set in settings");
            return;
        };
        console.info("Folder setting: " + extensionSettings.rootScriptFolder);

        const mainScriptPath: string = fileUtils.generateWorkspacePath([extensionSettings.rootScriptFolder, extensionSettings.rootScriptName]);

        if (await ampersandVersionChecker.getVersion() === undefined) {
            return;
        }

        const terminal = this.builder.setName("Ampersand generate functional spec")
            .setWorkingDir(['.'])
            .getTerminal();

        const documentationCommand: string = [
            "ampersand documentation",
            mainScriptPath,
            "--format " + extensionSettings.documentation.format,
            extensionSettings.graphicsSetting ? "" : "--no-graphics",
            extensionSettings.documentation.intro ? "" : "--no-Intro",
            extensionSettings.documentation.sharedLang ? "" : "--no-SharedLang",
            extensionSettings.documentation.diagnosis ? "" : "--no-Diagnosis",
            extensionSettings.documentation.conceptualAnalysis ? "" : "--no-ConceptualAnalysis",
            extensionSettings.documentation.dataAnalysis ? "" : "--no-DataAnalysis",
            "--language=" + extensionSettings.outputLanguage,
            "--output-dir " + extensionSettings.outputDir,
            extensionSettings.sqlBinaryTables ? "--sql-binary-tables" : "",
            "--verbosity " + extensionSettings.verbosity
        ]
            .filter((x) => x.trim() !== "")
            .join(" ");


        terminalUtils.runCommandsInExistingTerminal(terminal, [documentationCommand]);
    }
}