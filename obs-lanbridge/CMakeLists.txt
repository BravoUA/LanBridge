cmake_minimum_required(VERSION 3.22)
project(obs-lanbridge VERSION 1.2.0 LANGUAGES C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "macOS universal binary")

option(ENABLE_OPUS "Enable Opus low-delay decoding and PLC" ON)
set(LIBOBS_INCLUDE_DIR "" CACHE PATH "Path to obs-studio libobs headers directory")
set(LIBOBS_LIBRARY "" CACHE FILEPATH "Path to obs.lib / libobs import library (Windows)")

include(FetchContent)

if(ENABLE_OPUS)
    set(OPUS_BUILD_TESTING OFF CACHE BOOL "" FORCE)
    set(OPUS_BUILD_PROGRAMS OFF CACHE BOOL "" FORCE)
    FetchContent_Declare(
        opus
        GIT_REPOSITORY https://github.com/xiph/opus.git
        GIT_TAG v1.5.2
        GIT_SHALLOW TRUE
    )
    FetchContent_MakeAvailable(opus)
endif()

add_library(obs-lanbridge MODULE
    src/obs-lanbridge.c
)

set_target_properties(obs-lanbridge PROPERTIES
    PREFIX ""
    OUTPUT_NAME "obs-lanbridge"
)

if(ENABLE_OPUS)
    target_compile_definitions(obs-lanbridge PRIVATE LANBRIDGE_HAS_OPUS=1)
    target_link_libraries(obs-lanbridge PRIVATE opus)
endif()

if(WIN32)
    target_compile_definitions(obs-lanbridge PRIVATE
        _CRT_SECURE_NO_WARNINGS
        _WINSOCK_DEPRECATED_NO_WARNINGS
    )
    if(LIBOBS_INCLUDE_DIR AND LIBOBS_LIBRARY)
        target_include_directories(obs-lanbridge PRIVATE "${LIBOBS_INCLUDE_DIR}")
        target_link_libraries(obs-lanbridge PRIVATE "${LIBOBS_LIBRARY}" ws2_32 iphlpapi)
    else()
        find_package(libobs REQUIRED)
        target_link_libraries(obs-lanbridge PRIVATE OBS::libobs ws2_32 iphlpapi)
    endif()
elseif(APPLE)
    if(LIBOBS_INCLUDE_DIR)
        target_include_directories(obs-lanbridge PRIVATE "${LIBOBS_INCLUDE_DIR}")
    else()
        find_package(libobs REQUIRED)
        target_link_libraries(obs-lanbridge PRIVATE OBS::libobs)
    endif()
    set_target_properties(obs-lanbridge PROPERTIES
        BUNDLE TRUE
        BUNDLE_EXTENSION "plugin"
    )
    target_link_options(obs-lanbridge PRIVATE -Wl,-undefined,dynamic_lookup)
else()
    find_package(PkgConfig QUIET)
    if(PKG_CONFIG_FOUND)
        pkg_check_modules(LIBOBS QUIET libobs)
    endif()
    if(LIBOBS_INCLUDE_DIR)
        target_include_directories(obs-lanbridge PRIVATE "${LIBOBS_INCLUDE_DIR}")
        if(LIBOBS_LIBRARY)
            target_link_libraries(obs-lanbridge PRIVATE "${LIBOBS_LIBRARY}")
        endif()
    elseif(LIBOBS_FOUND)
        target_include_directories(obs-lanbridge PRIVATE ${LIBOBS_INCLUDE_DIRS})
        target_link_libraries(obs-lanbridge PRIVATE ${LIBOBS_LIBRARIES})
    else()
        find_package(libobs REQUIRED)
        target_link_libraries(obs-lanbridge PRIVATE OBS::libobs)
    endif()
    target_link_libraries(obs-lanbridge PRIVATE pthread)
endif()
