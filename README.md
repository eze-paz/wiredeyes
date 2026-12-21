# Mac screen

Shows a device's screen in a window of its own, over the existing `ssh` connection. Start it with the
"Mac screen" desktop shortcut. Nothing is installed on the devices you watch, except what each one
already needs (below).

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

- **ssh working with a key, no password asked** — the screen travels inside that ssh.
- **a screen-sharing server on port 5900.**

- **Mac:** turn on Screen Sharing; ssh is on when Remote Login is on. Port 5900 out of the box.
- **Windows:** Settings → System → For developers → enable "OpenSSH Server"; install TightVNC Server
  (its password is the one you type in this app). Put your key in `C:\Users\<you>\.ssh\authorized_keys`.

After a sign-in works, its username and password are remembered for that device and the next
connection signs in by itself. "Forget password" removes them.

## Tests

`node test-gate.mjs` checks the monthly code and the encrypted file. `node test.mjs` drives the real
page in a headless browser against a fake device. Both leave the folder as they found it.
