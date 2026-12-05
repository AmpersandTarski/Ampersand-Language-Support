set -e

printf '%s\n' 'Installing npm dependencies...'
npm ci --no-progress --foreground-scripts
printf '%s\n\n' 'npm dependencies installed.'
cat .devcontainer/welcome.txt
