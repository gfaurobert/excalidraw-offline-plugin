#pragma once

#include <QWebEngineUrlSchemeHandler>

class SchemeHandler : public QWebEngineUrlSchemeHandler {
  Q_OBJECT
public:
  explicit SchemeHandler(QObject *parent = nullptr);
  void setAppRoot(const QString &appRoot);
  void setAssetRoot(const QString &assetRoot);
  void requestStarted(QWebEngineUrlRequestJob *job) override;

private:
  QString appRoot_;
  QString assetRoot_;
};
