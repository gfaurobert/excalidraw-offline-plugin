import QtQuick
import QtQuick.Controls
import QtWebEngine
import QtWebChannel

ApplicationWindow {
    id: window
    width: 1280
    height: 800
    visible: true
    title: "Excalidraw Offline"
    color: exoffTheme ? exoffTheme.backgroundColor : "#0e0e14"

    WebChannel {
        id: channel
    }

    WebEngineView {
        id: view
        anchors.fill: parent
        backgroundColor: exoffTheme ? exoffTheme.backgroundColor : "#0e0e14"
        webChannel: channel
        url: "exoff://app/index.html"
        onLoadingChanged: function(loadRequest) {
            if (loadRequest.status === WebEngineView.LoadSucceededStatus) {
                view.runJavaScript("window.__EXOFF_LAUNCH__ = " + JSON.stringify({ file: launchFile, isNew: launchNew }) + ";")
            }
        }
    }

    Connections {
        target: exoffBridge
        function onTitleChanged(title) { window.title = title }
        function onFocusRequested() {
            window.raise()
            window.requestActivate()
        }
        function onCloseRequested() { Qt.quit() }
    }

    Component.onCompleted: {
        channel.registerObject("exoffBridge", exoffBridge)
    }
}
