cmake_minimum_required(VERSION 3.21)
project(omarchy-excalidraw LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)

find_package(Qt6 REQUIRED COMPONENTS Core Gui Qml Quick QuickControls2 Network Widgets Test)
find_package(Qt6 REQUIRED COMPONENTS WebEngineQuick WebChannel WebEngineCore)

set(EXOFF_CORE_SOURCES
  src/scene_io.cpp
  src/recent_store.cpp
  src/theme_apply.cpp
  src/file_watch.cpp
  src/control_socket.cpp
  src/stroke_validate.cpp
)

add_library(exoff_core STATIC ${EXOFF_CORE_SOURCES})
target_include_directories(exoff_core PUBLIC src)
target_link_libraries(exoff_core PUBLIC Qt6::Core Qt6::Network)

set(TEST_FIXTURE_DIR "${CMAKE_SOURCE_DIR}/../tests/fixtures")

function(exoff_add_test name)
  add_executable(${name} ../tests/${name}.cpp)
  target_link_libraries(${name} PRIVATE exoff_core Qt6::Test)
  target_compile_definitions(${name} PRIVATE TEST_FIXTURE_DIR="${TEST_FIXTURE_DIR}")
  add_test(NAME ${name} COMMAND ${name})
endfunction()

enable_testing()
exoff_add_test(test_scene_io)
exoff_add_test(test_own_write)
exoff_add_test(test_recent_migration)
exoff_add_test(test_path_confine)
exoff_add_test(test_theme_apply)
exoff_add_test(test_file_watch)
exoff_add_test(test_control_socket)
exoff_add_test(test_stroke_validate)
exoff_add_test(test_draw_chunks)

qt_add_executable(omarchy-excalidraw
  src/main.cpp
  src/scheme_handler.cpp
  src/bridge.cpp
)
target_include_directories(omarchy-excalidraw PRIVATE src)
target_link_libraries(omarchy-excalidraw PRIVATE
  exoff_core
  Qt6::Core
  Qt6::Gui
  Qt6::Qml
  Qt6::Quick
  Qt6::QuickControls2
  Qt6::Network
  Qt6::Widgets
  Qt6::WebEngineQuick
  Qt6::WebChannel
  Qt6::WebEngineCore
)
target_compile_definitions(omarchy-excalidraw PRIVATE
  EXOFF_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/qml"
  EXOFF_FRONTEND_DIST="${CMAKE_SOURCE_DIR}/../frontend/dist"
  EXOFF_ASSETS_DIR="${CMAKE_SOURCE_DIR}/../assets"
  EXOFF_SKILLS_DIR="${CMAKE_SOURCE_DIR}/../skills"
)

add_executable(test_save_dialog
  ../tests/test_save_dialog.cpp
  src/bridge.cpp
  src/scheme_handler.cpp
)
target_link_libraries(test_save_dialog PRIVATE exoff_core Qt6::Widgets Qt6::WebEngineCore Qt6::Test)
target_compile_definitions(test_save_dialog PRIVATE EXOFF_SKILLS_DIR="${CMAKE_SOURCE_DIR}/../skills")
add_test(NAME test_save_dialog COMMAND test_save_dialog)
