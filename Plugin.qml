import QtQuick
import "PayloadParse.js" as PayloadParse

Item {
    id: root
    property string omarchyPath
    property var shell
    property var manifest
    property var service
    property bool opened: false

    function hidePanel() {
        root.opened = false
        if (root.shell && root.manifest)
            root.shell.hide(root.manifest.id)
    }

    function open(payloadJson) {
        root.opened = true
        var parsed = PayloadParse.parseSummonPayload(payloadJson)
        if (!parsed.ok) {
            if (root.service && root.service.logError)
                root.service.logError(parsed.error)
            Qt.callLater(root.hidePanel)
            return
        }
        if (root.service) {
            if (parsed.path) root.service.openPath(parsed.path)
            else root.service.openStart()
        }
        Qt.callLater(root.hidePanel)
    }

    function close() {
        root.opened = false
    }
}
