cmake_minimum_required(VERSION 3.20)
project(anisync-torrent-engine LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(LibtorrentRasterbar CONFIG REQUIRED)
find_package(Threads REQUIRED)

add_executable(anisync-torrent-engine
  src/main.cpp
)

target_link_libraries(anisync-torrent-engine PRIVATE
  LibtorrentRasterbar::torrent-rasterbar
  Threads::Threads
)

if (WIN32)
  target_link_libraries(anisync-torrent-engine PRIVATE ws2_32 shell32)
  target_compile_definitions(anisync-torrent-engine PRIVATE _WIN32_WINNT=0x0A00 NOMINMAX)
endif()
