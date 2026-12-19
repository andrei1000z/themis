# Themis

Themis is a Windows chat app that runs AI models on your own computer. Your chats stay on your disk. The app goes online only to download a model, to run web search or weather when you turn them on, and to check for a new version at startup.

The interface is in English, with Romanian available in Settings.

![A chat in Themis](docs/chat.png)

## Install

1. Download `Themis-Setup-1.5.5.exe` from the [latest release](https://github.com/andrei1000z/themis/releases/latest) and run it.
2. The installer is not code-signed, so Windows SmartScreen may show a warning. Click "More info", then "Run anyway".
3. For the larger models, also install [Ollama](https://ollama.com/download). Atlas 3 works without it.

You need 64-bit Windows 10 or 11. Small models run with 8 GB of RAM; 4B-parameter models run well with 16 GB.

## What it does

- On first launch it reads your RAM, processor and graphics card, and "Pick the best models" recommends what fits your machine.
- Answers appear as they are written. You choose the model and how much it should think (Fast, Balanced, Deep).
- Models that support tools can search the web, calculate, and check the date and the weather. Each tool has a switch in the "+" menu.
- You can attach photos, PDFs and text files with the button, by pasting, or by dragging them into the window.
- You can dictate with the microphone (whisper.cpp transcribes locally) or talk to the model in voice mode.
- Chat history has full-text search, pinned chats, rename and Markdown export. A sent message can be edited and sent again.
- Code in answers is coloured and has a copy button.
- With "Run code" on, models that use tools can write JavaScript and run it in a sandbox (no files, no network, 10 second limit) to get exact results for statistics, dates, unit conversions or data you paste.
- Closing the window keeps Themis in the tray, next to the clock, so scheduled tasks still run. Settings can turn this off and can start Themis with Windows. Quit from the tray icon's menu.
- When a new version is out, one click downloads it, installs it and restarts the app.
- Long chats keep working: when a conversation outgrows what the model can read, the oldest turns are left out.
- Settings hold the theme, the language, the text size, the answer style (Precise, Balanced, Creative), personal instructions the model receives in every chat, and an option to read answers aloud.
- On laptops without a dedicated graphics card, Themis starts Ollama with Vulkan acceleration on the integrated one. On an i7-1255U with Iris Xe, prompt reading went from about 25 to 105 tokens per second.

### Pages, slides and designs

Ask for a presentation, a web page, a poster, a chart or a small game, or pick one under "Create" in the "+" menu. The model writes a single HTML page and Themis shows it next to the chat, live. From the panel you can reload it, go full screen, open it in your browser or save it as an `.html` file. The page runs in a sandbox: it can load libraries over https but cannot reach the app or your files.

![A presentation made by Qwen 3.5 4B](docs/artifact.png)

### Memory

With Memory on, models that use tools can save facts about you ("I study law", "I prefer short answers") and read them in every chat. Atlas 3 saves one when you write "ține minte că…". Settings > Memory lists everything saved; you can add, delete or clear it.

### Connectors (MCP)

Settings > Connectors takes any MCP server that runs on your computer, for example `npx -y @modelcontextprotocol/server-filesystem C:\Users\you\Documents`. Themis starts it and offers its tools to the model. Before each tool call it asks you, with the exact arguments; you can allow a connector for good.

### Scheduled tasks

Settings > Tasks sends a prompt by itself at a set time (every day, Monday to Friday, or once), in a new chat, and shows a notification. Tasks run while Themis is running, also with the window closed to the tray; a task missed today runs when you open the app.

![Choosing models](docs/models.png)

## Atlas 3

Atlas 3 is the third training round of our own model (the app called earlier rounds Atlas 1). It is a 47-million-parameter model trained from scratch on Romanian text. It ships in the installer and runs on an engine written for it in JavaScript, with the matrix-vector product in WebAssembly SIMD (`atlas.js`). The tests compare the engine with the PyTorch implementation, token by token. On an i7-1255U it writes about 60 tokens per second.

It is a very small model. It holds a short conversation in Romanian and often gets facts wrong. It cannot ask for a tool on its own, so the app picks one from the words in your message: a sum goes to the calculator (also a money problem such as "am 300 de lei și primesc 450"), "cât e ceasul" to the clock, "vremea în Cluj" to the forecast, and "caută…" and questions such as "cine e…" or "ce este…" to web search (a bare "caută pe net" searches the previous question). Sums, the time and the weather are shown directly. Search results are given to the model so it can answer from them.

The Atlas 3 weights are for non-commercial use only (CC BY-NC 4.0), because part of the training text carries that license.

## Shortcuts

| Keys | Action |
|---|---|
| Ctrl+N | New chat |
| Ctrl+K | Search chats |
| Ctrl+, | Settings |
| Enter / Shift+Enter | Send / new line |
| Esc | Stop the answer |

## For developers

The app is built with Electron and plain JavaScript, with no framework and no build step for the interface.

```
npm install
npm run vendor     # downloads the Atlas 3 weights and whisper.cpp into vendor/
npm start
npm run lint
npm run typecheck
npm test
npm run build      # writes the installer to release/
```

Main files:

- `main.js` starts the window, the app's own Ollama server (port 11435) and the Atlas process (port 11436).
- `atlas.js` holds the tokenizer, the model and the server for Atlas 3.
- `tools.js` holds the tools: calculator, web search, weather, date.
- `mcp.js` is the MCP client for connectors.
- `renderer/` holds the interface. `renderer/i18n.js` has the Romanian texts and `renderer/route.js` picks tools for Atlas.

## Licenses

The code is MIT licensed. The installer also contains whisper.cpp and the Whisper small model (MIT), the Google Sans Flex (OFL) and Material Symbols (Apache 2.0) fonts, pdf.js (Apache 2.0) and the Atlas 3 weights (CC BY-NC 4.0).
