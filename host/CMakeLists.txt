cmake_minimum_required(VERSION 3.21)
project(omarchy-excalidraw LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)

find_package(Qt6 REQUIRED COMPONENTS Core Test)

set(EXOFF_CORE_SOURCES
  src/scene_io.cpp
  src/recent_store.cpp
)

add_library(exoff_core STATIC ${EXOFF_CORE_SOURCES})
target_include_directories(exoff_core PUBLIC src)
target_link_libraries(exoff_core PUBLIC Qt6::Core)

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
