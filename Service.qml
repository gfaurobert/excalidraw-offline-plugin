import QtQuick
import Quickshell
import Quickshell.Io
import "ThemeParse.js" as ThemeParse
import "WindowMap.js" as WindowMap

Item {
    id: root
    property var shell
    property var manifest
    property string pluginDir: {
        var url = Qt.resolvedUrl(".").toString()
        return decodeURIComponent(url.replace("file://", "")).replace(/\/$/, "")
    }
    property string hostBinary: pluginDir + "/host/build/omarchy-excalidraw"
    property string setupScript: pluginDir + "/scripts/setup.sh"
    property bool setupReady: false
    property var pendingLaunch: null
    property string runtimeDir: (Quickshell.env("XDG_RUNTIME_DIR") || "/tmp") + "/gfaurobert.excalidraw-offline"
    property string themeFile: runtimeDir + "/theme.json"
    property var windowMap: ({})
    property var pathAlias: ({})
    property var lastTheme: ThemeParse.parseColorsToml("")
    property bool hasGoodTheme: false
    property int nextSessionId: 1
    property var sessions: []
    property int maxDrawingBytes: 67108864
    property string detectedFontFamily: ""
    property string systemFontFamily: (root.shell && root.shell.bar && root.shell.bar.fontFamily)
        ? String(root.shell.bar.fontFamily)
        : root.detectedFontFamily
    onSystemFontFamilyChanged: root.writeThemeFile()

    function logError(message) {
        console.warn("gfaurobert.excalidraw-offline: " + message)
    }

    function lookupKey(path) {
        if (root.windowMap[path]) return path
        if (root.pathAlias[path] && root.windowMap[root.pathAlias[path]]) return root.pathAlias[path]
        return path
    }

    function resolvedThemePayload() {
        var payload = ({})
        for (var k in root.lastTheme) payload[k] = root.lastTheme[k]
        if (root.systemFontFamily) payload.font_family = root.systemFontFamily
        return payload
    }

    function notifySessionsTheme() {
        for (var i = 0; i < root.sessions.length; i++)
            root.sessions[i].sendCommand({ cmd: "theme" })
    }

    function writeThemeFile() {
        themeFileView.setText(ThemeParse.themeToJson(root.resolvedThemePayload()))
        root.notifySessionsTheme()
    }

    function reloadOmarchyColors() {
        var target = Quickshell.env("HOME") + "/.local/state/omarchy/current/theme/colors.toml"
        colorsFile.path = ""
        colorsFile.path = target
    }

    function findSessionByKey(key) {
        for (var i = 0; i < root.sessions.length; i++) {
            if (root.sessions[i].mapKey === key) return root.sessions[i]
        }
        return null
    }

    function findSessionBySocket(socketPath) {
        for (var i = 0; i < root.sessions.length; i++) {
            if (root.sessions[i].socketPath === socketPath) return root.sessions[i]
        }
        return null
    }

    function attachExistingHost(socketPath) {
        if (!socketPath || root.findSessionBySocket(socketPath)) return null
        var session = sessionComponent.createObject(root, {
            managed: false,
            mapKey: "",
            kind: "",
            requestedPath: "",
            documentPath: "",
            socketPath: socketPath
        })
        root.sessions = root.sessions.concat([session])
        session.attach()
        return session
    }

    function spawnHost(args, mapKey, kind, requestedPath) {
        var session = sessionComponent.createObject(root, {
            managed: true,
            mapKey: mapKey,
            kind: kind,
            requestedPath: requestedPath || "",
            documentPath: requestedPath || "",
            commandArgs: args
        })
        root.sessions = root.sessions.concat([session])
        session.start()
        return session
    }

    function focusKey(key) {
        var session = findSessionByKey(key)
        if (session) session.focusWindow()
    }

    function shellQuote(value) {
        return "'" + String(value).replace(/'/g, "'\\''") + "'"
    }

    function launchSetupTerminal(action, path) {
        notifyProc.command = [
            "notify-send",
            "-a", "Excalidraw Offline",
            "-i", root.pluginDir + "/assets/icon.png",
            "Excalidraw Offline",
            "First-time setup running — downloading prebuilt release..."
        ]
        notifyProc.running = true

        var setupCmd = root.shellQuote(root.setupScript) + " --launch-action " + root.shellQuote(action)
        if (path) setupCmd += " --launch-path " + root.shellQuote(path)

        var innerScript = "omarchy-show-logo 2>/dev/null || true; " +
            setupCmd + "; " +
            "code=$?; " +
            "if (( code != 0 && code != 130 )); then omarchy-show-done $code 2>/dev/null || true; fi"

        setupTerminalProc.command = [
            "bash", "-c",
            "source omarchy-restart-gum 2>/dev/null || true; " +
            "exec setsid uwsm-app -p OOMPolicy=continue -- xdg-terminal-exec " +
            "--app-id=org.omarchy.terminal --title='Excalidraw Offline Setup' " +
            "-e bash -c " + root.shellQuote(innerScript)
        ]
        setupTerminalProc.running = true
    }

    function runLaunch(action, path) {
        if (action === "new") return root.openNew()
        if (action === "open" && path) return root.openPath(path)
        return root.openStart()
    }

    function ensureSetup(action, path) {
        if (root.setupReady) {
            // Consume one-shot verified state so subsequent spawns after
            // omarchy plugin update always re-check .setup-stamp vs git HEAD.
            root.setupReady = false
            return true
        }
        root.pendingLaunch = { action: action, path: path || "" }
        if (!setupCheckProc.running)
            setupCheckProc.running = true
        return false
    }

    function openStart() {
        if (!root.ensureSetup("start", ""))
            return JSON.stringify({ ok: true, settingUp: true })
        var decision = WindowMap.decideSpawn(root.windowMap, { kind: "start" })
        if (decision.action === "focus") {
            focusKey(decision.key)
            return JSON.stringify({ ok: true, path: null, focused: true })
        }
        var session = spawnHost(["--control-socket", "", "--theme-file", root.themeFile], "start", "start", "")
        if (!session) return JSON.stringify({ ok: false, error: "host binary missing" })
        return JSON.stringify({ ok: true, path: null, focused: false })
    }

    function openNew() {
        if (!root.ensureSetup("new", ""))
            return JSON.stringify({ ok: true, settingUp: true })
        var session = spawnHost(["--new", "--control-socket", "", "--theme-file", root.themeFile], "untitled", "untitled", "")
        if (!session) return JSON.stringify({ ok: false, error: "host binary missing" })
        return JSON.stringify({ ok: true, pid: session.pid })
    }

    function openEligiblePath(path) {
        if (!root.ensureSetup("open", path))
            return JSON.stringify({ ok: true, path: path, settingUp: true })
        var key = root.lookupKey(path)
        var decision = WindowMap.decideSpawn(root.windowMap, { kind: "open", path: key, exists: true })
        if (decision.action === "focus") {
            focusKey(decision.key)
            return JSON.stringify({ ok: true, path: decision.key, focused: true })
        }
        if (decision.action === "sendOpen") {
            var startSession = findSessionByKey("start")
            if (startSession) startSession.sendCommand({ cmd: "open", path: path })
            return JSON.stringify({ ok: true, path: path, focused: true })
        }
        var session = spawnHost(["--file", path, "--control-socket", "", "--theme-file", root.themeFile], path, "file", path)
        if (!session) return JSON.stringify({ ok: false, error: "host binary missing" })
        return JSON.stringify({ ok: true, path: path, focused: false })
    }

    function openPath(path) {
        if (!path || path.charAt(0) !== "/")
            return JSON.stringify({ ok: false, error: "path must be absolute" })
        var proc = fileCheckComponent.createObject(root, {
            targetPath: path,
            maxBytes: root.maxDrawingBytes
        })
        if (!proc)
            return JSON.stringify({ ok: false, error: "file check failed" })
        proc.running = true
        return JSON.stringify({ ok: true, path: path, checking: true })
    }

    function reloadPath(path) {
        var session = findSessionByKey(root.lookupKey(path))
        if (!session) return JSON.stringify({ ok: false, error: "no window has that path" })
        session.sendCommand({ cmd: "reload" })
        return JSON.stringify({ ok: true })
    }

    function listJson() {
        return JSON.stringify({ ok: true, windows: WindowMap.listWindows(root.windowMap) })
    }

    function rememberAlias(requestedPath, canonicalPath) {
        if (!requestedPath || !canonicalPath || requestedPath === canonicalPath) return
        var next = ({})
        for (var key in root.pathAlias) next[key] = root.pathAlias[key]
        next[requestedPath] = canonicalPath
        root.pathAlias = next
    }

    Component {
        id: fileCheckComponent
        Process {
            id: checkProc
            property string targetPath: ""
            property int maxBytes: root.maxDrawingBytes
            running: false
            command: [
                "sh", "-c",
                'p="$1"; max="$2"; [ -f "$p" ] && [ -r "$p" ] || exit 10; sz="$(stat -Lc %s -- "$p" 2>/dev/null)" || exit 11; [ -n "$sz" ] && [ "$sz" -le "$max" ] || exit 12',
                "_", targetPath, String(maxBytes)
            ]
            onExited: function(code) {
                if (code === 0) {
                    root.openEligiblePath(checkProc.targetPath)
                } else if (code === 12) {
                    root.logError("drawing exceeds size limit (" + checkProc.maxBytes + " bytes): " + checkProc.targetPath)
                } else {
                    root.logError("missing or unreadable drawing: " + checkProc.targetPath)
                }
                checkProc.destroy()
            }
        }
    }

    Process {
        id: fontDetectProc
        command: ["sh", "-c", "fc-match monospace -f '%{family}\n' 2>/dev/null | head -n1 | cut -d, -f1"]
        running: true
        stdout: StdioCollector {
            onStreamFinished: {
                var f = text.trim()
                if (f) root.detectedFontFamily = f
            }
        }
    }

    Process {
        id: runtimeMkdir
        command: ["mkdir", "-p", root.runtimeDir]
        running: true
        onExited: discoverProc.running = true
    }

    Process {
        id: discoverProc
        command: ['sh', '-c', 'for s in "$1"/host-*.sock; do [ -S "$s" ] && echo "$s"; done', '_', root.runtimeDir]
        stdout: StdioCollector {
            onStreamFinished: {
                var lines = text.split("
")
                for (var i = 0; i < lines.length; i++) {
                    var sockPath = lines[i].trim()
                    if (sockPath) root.attachExistingHost(sockPath)
                }
            }
        }
    }

    FileView {
        id: themeFileView
        path: root.themeFile
        atomicWrites: true
        onSaved: root.notifySessionsTheme()
    }

    Timer {
        id: themeReloadTimer
        interval: 60
        repeat: false
        onTriggered: root.reloadOmarchyColors()
    }

    FileView {
        id: themeGenerationFile
        path: Quickshell.env("HOME") + "/.local/state/omarchy/current/theme.generation"
        watchChanges: true
        printErrors: false
        onFileChanged: {
            reload()
            themeReloadTimer.restart()
        }
    }

    FileView {
        id: themeNameFile
        path: Quickshell.env("HOME") + "/.local/state/omarchy/current/theme.name"
        watchChanges: true
        printErrors: false
        onFileChanged: {
            reload()
            themeReloadTimer.restart()
        }
    }

    FileView {
        id: colorsFile
        path: Quickshell.env("HOME") + "/.local/state/omarchy/current/theme/colors.toml"
        watchChanges: true
        printErrors: false
        onLoaded: {
            root.lastTheme = ThemeParse.parseColorsToml(text())
            root.hasGoodTheme = true
            root.writeThemeFile()
        }
        onFileChanged: themeReloadTimer.restart()
        onLoadFailed: {
            if (!root.hasGoodTheme) {
                root.lastTheme = ThemeParse.parseColorsToml("")
                root.writeThemeFile()
            }
        }
    }

    Component {
        id: sessionComponent
        HostSession {}
    }

    component HostSession: Item {
        id: session
        property bool managed: true
        property bool everConnected: false
        property int attachTries: 0
        property string mapKey
        property string kind
        property string requestedPath: ""
        property string documentPath: ""
        property var commandArgs: []
        property int pid: 0
        property string socketPath: ""
        property int focusTries: 0

        function attach() {
            session.attachTries = 0
            sock.connected = true
        }

        function start() {
            session.socketPath = root.runtimeDir + "/host-" + Date.now() + "-" + root.nextSessionId + ".sock"
            root.nextSessionId += 1
            var args = [root.hostBinary]
            for (var i = 0; i < session.commandArgs.length; i++) {
                if (session.commandArgs[i] === "--control-socket") {
                    args.push("--control-socket")
                    args.push(session.socketPath)
                    i += 1
                    continue
                }
                if (session.commandArgs[i] === "") continue
                args.push(session.commandArgs[i])
            }
            hostProc.command = args
            hostProc.running = true
            if (hostProc.processId) session.pid = hostProc.processId
        }

        function sendCommand(command) {
            if (!sock.connected) return false
            sock.write(JSON.stringify(command) + "\n")
            sock.flush()
            return true
        }

        function focusWindow() {
            if (session.pid > 0) {
                focusProc.command = ["hyprctl", "dispatch", "focuswindow", "pid:" + session.pid]
                focusProc.running = true
            }
            session.focusTries = 0
            focusTimer.restart()
        }

        function restorePreviousDocument() {
            if (session.documentPath)
                session.sendCommand({ cmd: "open", path: session.documentPath })
            else if (session.kind === "untitled")
                session.sendCommand({ cmd: "open", path: "", untitled: true })
            else
                session.sendCommand({ cmd: "open", path: "" })
        }

        Process {
            id: hostProc
            stderr: StdioCollector {
                id: hostErr
                onStreamFinished: if (hostErr.text) root.logError(hostErr.text)
            }
            onStarted: session.pid = hostProc.processId
            onExited: function(code, status) {
                root.windowMap = WindowMap.removePid(root.windowMap, session.pid)
                sock.connected = false
                cleanupSock.command = ["rm", "-f", session.socketPath]
                cleanupSock.running = true
                if (code !== 0)
                    root.logError("host binary missing or crashed: " + root.hostBinary + " " + hostErr.text)
                root.sessions = root.sessions.filter(function(item) { return item !== session })
                session.destroy()
            }
        }

        Process { id: cleanupSock }
        Process { id: focusProc }

        Socket {
            id: sock
            path: session.socketPath
            parser: SplitParser {
                onRead: function(line) {
                    var event = JSON.parse(line)
                    if (event.event === "ready") {
                        var key = event.path ? event.path : (event.kind === "untitled" ? ("untitled:" + event.pid) : "start")
                        if (event.path && root.windowMap[event.path] && root.windowMap[event.path].pid !== event.pid) {
                            root.focusKey(event.path)
                            session.sendCommand({ cmd: "close" })
                            return
                        }
                        var next = WindowMap.removePid(root.windowMap, event.pid)
                        next[key] = { path: event.path, pid: event.pid, kind: event.kind }
                        root.windowMap = next
                        root.rememberAlias(session.requestedPath, event.path)
                        session.mapKey = key
                        session.pid = event.pid
                        session.kind = event.kind
                        session.documentPath = event.path ? event.path : ""
                    }
                    if (event.event === "pathChanged") {
                        var kind = event.kind ? event.kind : (event.path ? "file" : "start")
                        var target = event.path ? event.path : (kind === "untitled" ? ("untitled:" + session.pid) : "start")
                        if (target === "start" && root.windowMap.start && root.windowMap.start.pid !== session.pid) {
                            root.focusKey("start")
                            session.sendCommand({ cmd: "close" })
                            return
                        }
                        if (event.path && root.windowMap[event.path] && root.windowMap[event.path].pid !== session.pid) {
                            root.focusKey(event.path)
                            session.restorePreviousDocument()
                            return
                        }
                        var rekeyed = WindowMap.removePid(root.windowMap, session.pid)
                        rekeyed[target] = { path: event.path, pid: session.pid, kind: kind }
                        root.windowMap = rekeyed
                        session.mapKey = target
                        session.kind = kind
                        session.documentPath = event.path ? event.path : ""
                    }
                    if (event.event === "closed") {
                        root.windowMap = WindowMap.removePid(root.windowMap, event.pid)
                    }
                }
            }
            onConnectedChanged: {
                if (sock.connected) {
                    session.everConnected = true
                    session.attachTries = 0
                    if (session.focusTries > 0) session.sendCommand({ cmd: "focus" })
                } else if (!session.managed && session.everConnected) {
                    if (session.pid > 0) root.windowMap = WindowMap.removePid(root.windowMap, session.pid)
                    root.sessions = root.sessions.filter(function(item) { return item !== session })
                    session.destroy()
                }
            }
        }

        Timer {
            interval: 100
            repeat: true
            running: true
            onTriggered: {
                if (!sock.connected) {
                    if (!session.managed) {
                        session.attachTries += 1
                        if (session.attachTries >= 5) {
                            stop()
                            cleanupSock.command = ["rm", "-f", session.socketPath]
                            cleanupSock.running = true
                            root.sessions = root.sessions.filter(function(item) { return item !== session })
                            session.destroy()
                            return
                        }
                    }
                    sock.connected = true
                }
            }
        }

        Timer {
            id: focusTimer
            interval: 100
            repeat: true
            onTriggered: {
                session.focusTries += 1
                if (session.sendCommand({ cmd: "focus" }) || session.focusTries >= 20) {
                    if (session.focusTries >= 20 && !sock.connected)
                        root.logError("focus retry exhausted for pid " + session.pid)
                    focusTimer.stop()
                }
            }
        }
    }

    IpcHandler {
        target: "excalidraw"

        function open(path: string): string {
            return root.openPath(path)
        }

        // QML rejects a function named new; the escape keeps the IPC method name.
        function \u006eew(): string {
            return root.openNew()
        }

        function reload(path: string): string {
            return root.reloadPath(path)
        }

        function list(): string {
            return root.listJson()
        }
    }

    Process {
        id: setupCheckProc
        command: [root.setupScript, "--check"]
        onExited: function(code) {
            if (code === 0) {
                root.setupReady = true
                if (root.pendingLaunch) {
                    var req = root.pendingLaunch
                    root.pendingLaunch = null
                    root.runLaunch(req.action, req.path)
                }
            } else {
                root.setupReady = false
                if (root.pendingLaunch) {
                    var req2 = root.pendingLaunch
                    root.pendingLaunch = null
                    root.launchSetupTerminal(req2.action, req2.path)
                }
            }
        }
    }

    Process { id: notifyProc }
    Process { id: setupTerminalProc }
    Process {
        id: desktopEntryProc
        command: [root.setupScript, "--install-desktop"]
    }

    Component.onCompleted: {
        root.writeThemeFile()
        setupCheckProc.running = true
        desktopEntryProc.running = true
    }
}
