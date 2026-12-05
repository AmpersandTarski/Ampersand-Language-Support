# Ampersand-Language-Support

This extension provides langauge support for the [Ampersand](http://ampersandtarski.github.io/) Definition Language [(ADL)](https://ampersandtarski.gitbook.io/documentation). This is a language that allows one to define an application in terms of state (expressed in terms of concepts, relations and relation algebraic invariant rules), and interfaces that allow for state changes. The [tooling](https://github.com/AmpersandTarski/Ampersand) takes an ADL-script, and generates a complete web-application.

## Features

- syntax coloring grammar (also for prototype logfiles)
- syntax coloring theme (for ADL, and prototype logfiles)
- snippets that help you write the common language constructs
- syntax and type checking as you type

## Requirements

- In order to use the ampersand commands, it is required that you have [the ampersand executable](https://github.com/AmpersandTarski/Ampersand/releases/latest) in your path. Make sure it is a recent version.
- In order to get syntax coloring, select the Ampersand coloring theme as the default theme for `.adl` (and `*.amplog`) files. The reason for this is that default syntax coloring is designed for traditional languages (e.g. PHP), and Ampersand is far from that. 

## Developing in a dev container

Choose **Node.js & TypeScript** in VS Code to use its built-in SSH agent forwarding. This configuration needs no dedicated agent directory on the host. [VS Code SSH credential documentation](https://code.visualstudio.com/remote/advancedcontainers/sharing-git-credentials#_using-ssh-keys)

If agent forwarding fails in WSL, set up the optional direct connection from a
WSL terminal. Use a directory reserved for the agent socket and replace
`id_ed25519` with the name of your existing GitHub key if needed.

```sh
install -d -m 700 "$HOME/.ssh/devcontainer-agent"
agent_socket="$HOME/.ssh/devcontainer-agent/agent.sock"
if [ ! -S "$agent_socket" ]; then
    ssh-agent -a "$agent_socket" >/dev/null
fi
export SSH_AUTH_SOCK="$agent_socket"
ssh-add "$HOME/.ssh/id_ed25519"
ssh-add -l
```

From the same WSL terminal, open the repository with `code .`. In the Command
Palette, run **Dev Containers: Reopen in Container** and choose
**Node.js & TypeScript (WSL SSH agent)**. If the repository is already open in a
container, use **Dev Containers: Switch Container**. The WSL variant mounts only
the dedicated socket directory, read-only. The private key stays in WSL.

In the VS Code terminal inside the WSL variant, verify the connection with
`ssh-add -l` and `git fetch origin`.

## How to use this extension

### Ampersand: checker

A cool feature is the syntax- and typechecking of your ampersand script. To use this, you should be working in a workspace. The workspace has a root directory. In that directory, you should create a file named `.ampersand`. That file must contain a single line, which contains the relative path to your root ampersand file.

The checker should load automatically, when the extension is activated. If for some reason this doesn't work, you can spin it off manually by using the command `Ampersand: Start checker`. The checker will read the content of the `.ampersand` file. Then it will check that file and all included files. Errors or warnings will show up each time you save the file. In combination with autosave, this helps you to find errors as you type.

### Syntax colouring

This works best with the ampersand theme:
  ```Select theme `Ampersand` (File > Preferences > Color Theme > Ampersand)```

## Known Issues

Features are currently testable, and may contain bugs. Please create an [issue](https://github.com/AmpersandTarski/Ampersand-Language-Support/issues) if you find a mistake.

## Acknowledgements

The way the syntax- and typechecking of Ampersand is made available to the VScode extention was very much inspired by the awsome work Neil Mitchell did for the [ghcid extension](https://github.com/ndmitchell/ghcid.). I shamelessly copied and modified parts of his work. Thanks Neil!

## Release Notes

The releasenotes can be found [here](./CHANGELOG.md).

**Enjoy!**
