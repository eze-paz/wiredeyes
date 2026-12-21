# Wiredeyes

Shows a device's screen in a window of its own, over the existing `ssh` connection. Start it with the
"Wiredeyes" desktop shortcut. Nothing is installed on the devices you watch, except what each one
already needs (below).

## Installing it on another Windows PC

Copy this whole folder there (including `node_modules` and, if you want the same code and devices,
`gate.json` and `devices.json`), then double-click `Install Wiredeyes.cmd` (or run `install.ps1` by
right-clicking it and choosing "Run with PowerShell"). It installs Node.js LTS if it is missing (Windows asks for administrator rights only
in that case), installs the app dependencies, and creates the desktop shortcut. A winget installation
is tried first; otherwise a fixed, checksum-verified MSI from nodejs.org is used. It is safe to run
again at any time and never touches the saved code or devices.

## First start and the monthly code

The first start shows a QR code: scan it with your phone's authenticator app, then type the 6 digits
it shows. The code renews once a month and the app asks for the new one at the first start of each
month. That code is also the key that encrypts the remembered passwords, so nobody who copies this
folder can read them without it. If your authenticator app cannot show a monthly code (it must accept
a 30-day period), run `node server.mjs --code` here to see this month's code.

Deleting `gate.json` starts the code setup over. Deleting `devices.json` forgets the devices and
passwords.

## Devices

Add any device from the list. Each one needs:

- **ssh working with a key, no password asked** — the ssh tunnel is the fallback path.
- **a screen-sharing server on port 5900.**

A device is an identity, not an address. Each connection tries every way of reaching it at once and
takes the first that answers, so two devices on the same network talk directly instead of detouring
through the internet; if no direct path answers, the ssh tunnel carries the screen. The app says
which path it took ("via local network" / "via SSH tunnel"). Devices seen on the current network are
also offered from a "Nearby" list found by browsing the network's screen-sharing announcements
(mDNS) — they are only suggestions, and adding one still needs your ssh key on it. A future tunnel
hub (WireGuard) slots in as just another endpoint kind.

- **Mac:** turn on Screen Sharing; ssh is on when Remote Login is on. Port 5900 out of the box.
- **Windows:** Settings → System → For developers → enable "OpenSSH Server"; install TightVNC Server
  (its password is the one you type in this app). Put your key in `C:\Users\<you>\.ssh\authorized_keys`.

After a sign-in works, its username and password are remembered for that device and the next
connection signs in by itself. "Forget password" removes them.

## Tests

`node test-gate.mjs` checks the monthly code and the encrypted file. `node test.mjs` drives the real
page in a headless browser against a fake device, covering both paths (a reachable LAN endpoint and
the ssh fallback). Both leave the folder as they found it.
