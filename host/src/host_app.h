#pragma once

#include <QApplication>

// The host window is Qt Quick, but ExoffBridge opens widget dialogs
// (QFileDialog, QMessageBox). Those abort the process unless the
// application object is a QApplication, so never downgrade this to
// QGuiApplication.
using ExoffApplication = QApplication;
