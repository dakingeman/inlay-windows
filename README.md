<p align="center"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/images/still/banner.png"><img src="docs/images/banner.svg" width="100%" alt="Inlay for Windows. Use Windows with your controller. Free and open source."></picture></p>

<h1 align="center">Inlay for Windows</h1>

<p align="center"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/images/still/what-your-controller-can-do.png"><img src="docs/images/what-your-controller-can-do.svg" width="100%" alt="What your controller can do: move and snap windows, type anywhere, click and right-click, switch windows, search in Start, your own shortcuts"></picture></p>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/badge/Download%20for%20Windows-72D6E8?style=flat-square&labelColor=72D6E8" alt="Download for Windows" height="34"></a>
</p>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/github/v/release/dakingeman/inlay-windows?style=flat-square&color=2A2C35&labelColor=16171D&label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Windows-11-2A2C35?style=flat-square&labelColor=16171D" alt="Windows 11">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/dakingeman/inlay-windows?style=flat-square&color=2A2C35&labelColor=16171D" alt="Licence: GPL-3.0"></a>
  <img src="https://img.shields.io/badge/tracking-none-2A2C35?style=flat-square&labelColor=16171D" alt="No tracking">
</p>

**Point, click and type on your PC with a game controller.** Made for a PC on the TV, a handheld PC, or a PC you stream to another device. The left stick moves the pointer, A clicks, and a keyboard opens when you click into a text box.

When a game is in front, Inlay goes quiet by itself. When you leave the game, it's back.

Free and open source. No ads, no accounts, no tracking.

**On Android?** [Inlay for Android](https://github.com/dakingeman/inlay) is the same keyboard for phones, handhelds and TVs.

<p align="center"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/images/still/pick-up-any-window.png"><img src="docs/images/pick-up-any-window.svg" width="100%" alt="Pick up any window with RT and A, then move, resize, snap, fill the screen, minimise or close it"></picture></p>

<p align="center"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/images/still/keyboard.png"><img src="docs/images/keyboard.svg" width="100%" alt="The keyboard opens when you click a text box, has three sizes, and moves with RT and the left stick"></picture></p>

<p align="center"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/images/still/your-own-shortcuts.png"><img src="docs/images/your-own-shortcuts.svg" width="100%" alt="Your own shortcuts: volume, screenshots, a program, text you use often, or any key combination"></picture></p>

## Also in there

<table>
<tr><td width="50%"><b>Quiet in games</b><br>With a game in front, your controller belongs to the game.</td><td width="50%"><b>Leave a game without the mouse</b><br>A quick tap of the Xbox button opens the window switcher.</td></tr>
<tr><td><b>A speed that suits you</b><br>A short exercise finds it. LT goes slow for small things.</td><td><b>Test your buttons</b><br>Press everything and see what works, and how long you hold it.</td></tr>
<tr><td><b>Finishes your words</b><br>Press the right stick to take the first suggestion. Hold A on a letter for its accents.</td><td><b>Xbox, PlayStation or Switch</b><br>The button pictures match your controller.</td></tr>
<tr><td><b>Make it yours</b><br>10 themes, 16 colours, three key shapes and nine sound packs.</td><td><b>Bring your look from your handheld</b><br>Type the short look code from Inlay for Android.</td></tr>
<tr><td><b>Easier on your hands</b><br>Shorter or longer holds, and dragging without holding a button.</td><td><b>Gets on with other programs</b><br>Settings shows when Steam, Xbox Game Bar or JoyXoff would react too.</td></tr>
</table>

## Install

1. **[Download the installer](../../releases/latest)**, the file ending in `-setup.exe`, and open it. It installs just for you, so no administrator password is needed.
2. Pick up your controller and follow the short set-up.

You need Windows 11 and a controller Windows sees as an Xbox controller. [Which ones work?](#good-to-know)

**Windows may warn you about it.** Inlay is new and isn't signed yet, because the certificate that tells Windows who made an app usually costs money. So Windows can't say who it's from and may ask whether you're sure. All the code is here if you want to check it or build it yourself.

If you're happy to go ahead, choose **More info**, then **Run anyway**. After **More info** it looks like this:

<p><img src="docs/images/windows-notice.png" width="360" alt="The Windows notice after choosing More info. It says Windows protected your PC, unknown publisher, with the buttons Run anyway and Don't run"></p>

**Smart App Control:** on some Windows 11 PCs this setting blocks unsigned apps completely. If it's on for you, Inlay can't run there yet. Please don't switch it off just for Inlay.

## What Inlay can see, and why

An app that types and clicks for you should say exactly what it does.

| Inlay | Why |
|-|-|
| Reads your controller, also in the background | So the buttons work in every app |
| Sends key presses, mouse moves and clicks | That's how it types and points |
| Checks which program is in front | To go quiet when it's a game |
| Reads lists of installed games (Steam, Epic, GOG and Windows' own) | To know what counts as a game |
| Notices when a text box is selected | To open the keyboard for you |
| Reads a few Steam and Xbox Game Bar settings, and Steam's controller log | To tell you when they'd clash with Inlay |
| Shows its lit key inside your own mouse arrow while it's on | So the key never trails behind. Your arrow is put back when Inlay switches off or closes |

**Inlay sends nothing you type or do anywhere.** It has no accounts and no statistics. Its windows are drawn by WebView2, a part of Windows made by Microsoft. Inlay blocks what it can of WebView2's own internet use, but Microsoft keeps it up to date and [collects basic data about how well it runs](https://learn.microsoft.com/microsoft-edge/webview2/concepts/data-privacy). If a PC doesn't have WebView2, the installer downloads it from Microsoft.

**What it doesn't do:** it never writes down what you type and has no accounts or statistics. It doesn't run as administrator, install drivers or touch a game's files. It only changes an Xbox Game Bar setting if you ask it to, and it can put it back.

Your settings are in `%APPDATA%\Inlay`. A small log with times and positions, for finding stutters, is in `%LOCALAPPDATA%\Inlay`. Both stay on your PC.

## Good to know

<details>
<summary><b>Which button does what?</b></summary>
<br>

**On the desktop**

| Button | What it does | With RT held |
|-|-|-|
| Left stick | Move the pointer | |
| Right stick | Scroll | Flick left or right: back, forward |
| A | Click · hold to drag | Pick up the window |
| B | Go back (Esc) | Close the window (hold) |
| X | Right-click | Undo |
| Y | Open the keyboard | Select all |
| D-pad | Arrow keys | Left, right: switch windows · up: Start, ready to type · down: show the desktop |
| LB / RB | Free, for a job of your own | Copy / paste |
| LT | Slow and precise | |
| Menu | Enter | Inlay Settings |
| View | See all windows · hold for your shortcuts | |
| Press the left stick | Find my pointer | Pointer to the other screen |
| Press the right stick | While scrolling: jump to the top or the end | |
| Xbox button | Switch windows, also from a game | |

**On the keyboard**

| Button | What it does | With RT held |
|-|-|-|
| D-pad or left stick | Move the highlight | Left stick: move the keyboard |
| A | Type · hold for accents | One capital letter |
| B | Close the keyboard | |
| X | Delete | Undo |
| Y | Space | Accent the last letter |
| RT | Shift · tap twice for caps lock | |
| LT | Symbols and numbers | |
| LB / RB or right stick | Move the text cursor | Jump a whole word |
| Menu | Enter | |
| View | Select text · twice for everything | |
| Press the left stick | Keyboard size | |
| Press the right stick | Take the first suggested word | |

You can change the desktop buttons in **Settings → Buttons**. **Settings → Help** shows the whole list in your controller's own icons.

</details>

<details>
<summary><b>Which controllers work?</b></summary>
<br>

Any controller Windows sees as an Xbox controller. That covers Xbox controllers and most others with an Xbox mode. PlayStation and Switch controllers need a program that presents them as an Xbox controller, such as Steam or DS4Windows. Inlay can show their button icons either way.

</details>

<details>
<summary><b>Does it work together with Steam?</b></summary>
<br>

Yes. In games, Inlay stays out of the way. If you gave your controller a desktop layout in Steam, Steam moves the mouse too and one press can count twice on the desktop. **Settings → Controller** tells you when Inlay notices that.

</details>

<details>
<summary><b>How does it know a game is in front?</b></summary>
<br>

It looks at where the program is installed (Steam, Epic, GOG and the Xbox app's game folder) and at the list of games Windows keeps itself. A game none of them know won't be noticed: with the game open, right-click Inlay's symbol by the clock and choose **Stay quiet in** (the game's name), and Inlay remembers. Or hold **View + Menu** to switch Inlay off. Either way, please [tell me which game it was](https://github.com/dakingeman/inlay-windows/issues/new/choose).

</details>

<details>
<summary><b>Is it safe with anti-cheat?</b></summary>
<br>

Inlay sends nothing while a game it recognises is in front and never touches the game itself. The one exception is the window switcher, with up to two shortcuts you can set up in it, and Inlay pauses both over a game while an anti-cheat program it knows is running. I can't promise how every anti-cheat sees it, so if you're worried, quit Inlay before you play.

</details>

<details>
<summary><b>Why does it do nothing in some windows?</b></summary>
<br>

Windows doesn't let normal apps control programs that run as administrator. Inlay tells you when that happens.

</details>

<details>
<summary><b>Can I type in other languages?</b></summary>
<br>

The keyboard and its suggestions are English for now. Accents work (é, ñ, ü and more). More languages are planned.

</details>

<details>
<summary><b>Does it work on Windows 10?</b></summary>
<br>

I haven't tested it there. If you try it, please tell me how it went.

</details>

<details>
<summary><b>Is it really free?</b></summary>
<br>

Yes. No ads, nothing to buy, no account. The code is open source under GPL-3.0.

</details>

<details>
<summary><b>How do I update or remove it?</b></summary>
<br>

**Update:** download the new version and install it over the old one. Your settings and buttons stay.

**Remove:** use Windows' own list of installed apps. Your settings stay in case you come back, unless you tick **Also delete my Inlay settings and buttons**. That also puts back an Xbox Game Bar setting Inlay changed for you.

</details>

<details>
<summary><b>What was it tested on?</b></summary>
<br>

| PC | Controller | Result |
|-|-|-|
| Windows 11 desktop | Flydigi Vader 5 Pro | Tested the most |
| The same PC, streamed to an AYN Odin 2 Portal | The Portal's own controls | Works |

Tried it on something else, such as a handheld PC? Please [tell me how it went](https://github.com/dakingeman/inlay-windows/issues/new/choose), even if it worked perfectly.

</details>

[What changed in each version](CHANGELOG.md) · [Report a problem](https://github.com/dakingeman/inlay-windows/issues/new/choose)

## Who made this

I'm Emre, and I don't write code. **Every line of this app was written by Claude**, Anthropic's AI. I came up with it, decided how it should look, feel and sound, and tested it on my own PC until it felt right.

I'm sharing it to give something back to the community. There's no catch and nothing is for sale.

I can only test it on what I own. If something goes wrong on yours, please [tell me](https://github.com/dakingeman/inlay-windows/issues/new/choose). And if you can read code, improvements are very welcome.

<details>
<summary><b>Build it yourself</b></summary>
<br>

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) and Microsoft's C++ Build Tools.

1. In `app/web`: `npm install`, then `npm run build`.
2. In `app`: `cargo build --release`. The app is `app/target/release/inlay.exe`.
3. For the installer, in `app`: `npx @tauri-apps/cli@2 build`.

`cargo test` in `app` runs the checks. What it's built with, and why:

| Part | What it's for |
|-|-|
| tauri, tauri-build | The keyboard and Settings windows |
| webview2-com | Lets the hidden keyboard give its memory back |
| windows-sys | Reading the controller, sending keys and mouse moves, the game check |
| windows, windows-core | Noticing a selected text box, hiding Windows' own controller keyboard, the Start with Windows shortcut |
| serde_json | Messages between the app and its pages |
| Vite, TypeScript | Build the pages. Not part of the installed app |

</details>

<details>
<summary><b>Credits and licence</b></summary>
<br>

- Licence: GPL-3.0, see [`LICENSE`](LICENSE). Details of everything below are in [CREDITS.md](CREDITS.md).
- Inlay's controller pictures, sounds and look come from [Inlay for Android](https://github.com/dakingeman/inlay).
- Font: Atkinson Hyperlegible Next, SIL Open Font Licence.
- English word list: FrequencyWords by Hermit Dave, cleaned in the Inlay-Revised fork by haneeshraja, CC BY-SA 4.0.
- PlayStation controller drawing: after "Dualshock 4 Layout" by Tokyoship, CC BY 3.0.
- Photos in the pictures: Paul Carmona, David Emrich, SpaceX and @prostotakphoto on [Unsplash](https://unsplash.com), and dinkobraz, RichardMc, suju-foto, NinaSagemerten and others on [Pixabay](https://pixabay.com). Thank you. They're under those sites' own licences, not GPL.
- The big pictures are drawn, and the apps and games in them are made up. The keyboard in them is Inlay's own. The Windows notice is a real screenshot.
- Controller names belong to their makers. Inlay isn't connected to Microsoft, Sony, Nintendo or Valve.

</details>
