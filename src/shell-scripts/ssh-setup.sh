#!/bin/bash

# SSH Key Setup Script for macOS
# Makes SSH keys persist across sessions using macOS Keychain

set -e

SSH_DIR="$HOME/.ssh"
SSH_CONFIG="$SSH_DIR/config"

# Show usage if no parameter provided
if [ -z "$1" ]; then
    echo "Usage: $0 <key_name>"
    echo ""
    echo "Sets up an SSH key to persist across sessions using macOS Keychain."
    echo ""
    echo "Examples:"
    echo "  $0 id_ed25519"
    echo "  $0 id_rsa"
    echo "  $0 github_key"
    echo ""
    echo "Available keys in $SSH_DIR:"
    ls "$SSH_DIR"/*.pub 2>/dev/null | sed 's/\.pub$//' | xargs -I {} basename {} || echo "  (none)"
    if [ -d "$SSH_DIR/keys" ]; then
        echo ""
        echo "Available keys in $SSH_DIR/keys:"
        ls "$SSH_DIR/keys"/*.pub 2>/dev/null | sed 's/\.pub$//' | xargs -I {} basename {} || echo "  (none)"
    fi
    exit 1
fi

KEY_NAME="$1"

# Check if key is in keys/ subdirectory or root .ssh
if [ -f "$SSH_DIR/keys/$KEY_NAME" ]; then
    KEY_PATH="$SSH_DIR/keys/$KEY_NAME"
else
    KEY_PATH="$SSH_DIR/$KEY_NAME"
fi

echo "=== macOS SSH Key Persistence Setup ==="
echo ""

# Check if the key exists
if [ ! -f "$KEY_PATH" ]; then
    echo "ERROR: SSH key not found at $KEY_PATH"
    echo ""
    echo "Available keys in $SSH_DIR:"
    ls "$SSH_DIR"/*.pub 2>/dev/null | sed 's/\.pub$//' | xargs -I {} basename {} || echo "  (none)"
    if [ -d "$SSH_DIR/keys" ]; then
        echo ""
        echo "Available keys in $SSH_DIR/keys:"
        ls "$SSH_DIR/keys"/*.pub 2>/dev/null | sed 's/\.pub$//' | xargs -I {} basename {} || echo "  (none)"
    fi
    exit 1
fi

echo "Found SSH key: $KEY_PATH"
echo ""

# Add key to macOS Keychain
echo "Adding key to macOS Keychain..."
ssh-add --apple-use-keychain "$KEY_PATH"
echo "✓ Key added to Keychain"
echo ""

# Create or update SSH config
echo "Configuring $SSH_CONFIG..."

# Backup existing config if it exists
if [ -f "$SSH_CONFIG" ]; then
    cp "$SSH_CONFIG" "$SSH_CONFIG.backup.$(date +%Y%m%d%H%M%S)"
    echo "  (backed up existing config)"
fi

# Check if Host * block already exists with our settings
if grep -q "AddKeysToAgent yes" "$SSH_CONFIG" 2>/dev/null && \
   grep -q "UseKeychain yes" "$SSH_CONFIG" 2>/dev/null; then
    echo "✓ SSH config already has Keychain settings"
else
    # Add the configuration
    cat >> "$SSH_CONFIG" << EOF

# Auto-added by ssh-setup.sh on $(date +%Y-%m-%d)
# Persist SSH keys using macOS Keychain
Host *
    AddKeysToAgent yes
    UseKeychain yes
    IdentityFile $KEY_PATH
EOF
    echo "✓ SSH config updated"
fi

# Set correct permissions
chmod 600 "$SSH_CONFIG"
chmod 600 "$KEY_PATH"
chmod 644 "$KEY_PATH.pub" 2>/dev/null || true

# Configure Git to use macOS Keychain credential helper
echo "Configuring Git to use macOS Keychain..."
CURRENT_HELPER=$(git config --global credential.helper 2>/dev/null || true)
if [ "$CURRENT_HELPER" = "osxkeychain" ]; then
    echo "✓ Git credential helper already set to osxkeychain"
else
    git config --global credential.helper osxkeychain
    echo "✓ Git credential.helper set to osxkeychain"
fi

echo ""
echo "=== Setup Complete ==="
echo ""
echo "Your SSH key will now persist across terminal sessions and reboots."
echo ""
echo "Verify with: ssh-add -l"
echo ""
