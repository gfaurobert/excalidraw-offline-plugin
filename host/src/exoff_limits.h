#pragma once

#include <QtGlobal>

namespace exoff {

// Maximum size for a single .excalidraw document read from disk.
inline constexpr qint64 kMaxDrawingBytes = 64 * 1024 * 1024;
// Embedded/binary assets referenced from a scene file.
inline constexpr qint64 kMaxAssetBytes = 32 * 1024 * 1024;
// Maximum cumulative asset bytes materialized for a single drawing.
inline constexpr qint64 kMaxTotalAssetBytes = 64 * 1024 * 1024;
// Buffered bytes on the per-session control socket (one newline-delimited JSON line).
inline constexpr qint64 kMaxControlSocketBufferBytes = 1024 * 1024;
// Maximum concurrent clients connected to one host's control socket.
inline constexpr int kMaxControlSocketClients = 16;
// File ids persisted under assets/ when saving a scene.
inline constexpr int kMaxAssetIdLength = 128;

// Live freehand stroke playback validation bounds.
inline constexpr int kMaxStrokeCount = 500;
inline constexpr int kMaxPointsPerStroke = 4096;
inline constexpr int kMaxTotalStrokePoints = 32768;
inline constexpr double kMinStrokeWidth = 0.25;
inline constexpr double kMaxStrokeWidth = 64.0;
inline constexpr double kMinStrokeOpacity = 0.0;
inline constexpr double kMaxStrokeOpacity = 100.0;
inline constexpr double kMinStrokeRoughness = 0.0;
inline constexpr double kMaxStrokeRoughness = 3.0;
inline constexpr double kMaxDrawDurationMs = 120000.0;
inline constexpr double kMaxDrawPauseMs = 5000.0;
inline constexpr double kMaxCoordinateAbs = 1000000.0;
inline constexpr int kMaxRequestIdLength = 128;
// Chunked upload of one live drawing: maximum chunks and assembled JSON size.
inline constexpr int kMaxDrawChunks = 64;
inline constexpr qint64 kMaxAssembledDrawBytes = 8 * 1024 * 1024;

}  // namespace exoff
