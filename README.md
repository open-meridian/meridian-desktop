# meridian-desktop

The Open Meridian desktop application: a hardened Electron browser with a trading desk's window manager, pointed at
one or more Open Meridian deployments. It shows the deployment's own pages and adds nothing a page can call.

- **The bar** shows your deployment's widget catalogue once you sign in; each plugin opens in a window of its own, on
  the plugin's own page, and its Dashboard link opens its page in the dashboard, with its Summary and Settings.
- **Windows** carry a frame that names the deployment and the plugin, snap to each other's edges, and can be pinned
  on top.
- **Desktop layouts** keep where your windows are and what they show. From the bar you save, open, rename, remove,
  export and import them, and mark one to open when the desktop starts. They live on your machine only. A layout
  saved on more displays than the machine now has opens every window on screen.
- **A keyboard shortcut** brings the bar forward from anywhere. You can change it or turn it off in the bar.
- **Signing out** of a deployment closes its windows, after offering to save the desktop layout.
- **Each deployment** has its own cookies and storage. A self-signed certificate is shown with its fingerprint and
  pinned once you accept it; a changed one is refused until you accept it again.
- **Sign-in** is your deployment's own: local accounts and LDAP inside the window. A deployment that signs in
  through a firm's identity provider asks you to use your browser for now.

## Run it from source
```
npm ci
node node_modules/electron/install.js
npm start
```
Then add your deployment's address in the bar, for example `http://meridian.localhost` for a deployment
`meridian up` made on this machine.

Licensed under the GNU Affero General Public License, version 3 or later. See [LICENSE](LICENSE) and
[NOTICE](NOTICE).
