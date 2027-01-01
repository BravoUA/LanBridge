cmake_minimum_required(VERSION 3.22)
project(LanBridge VERSION 1.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "macOS universal binary")

option(BUILD_OBS_PLUGIN "Build native OBS Studio audio source plugin" ON)
option(ENABLE_FLAC "Enable low-latency libFLAC lossless codec" ON)
option(ENABLE_OPUS "Enable Opus restricted low-delay codec with FEC" ON)
option(ENABLE_DISCOVERY "Enable automatic LAN stream discovery beacons" ON)
option(ENABLE_ASRC "Enable adaptive clock-drift compensation" ON)
option(ENABLE_ENCRYPTION "Enable optional PSK authenticated encryption" OFF)
option(ENABLE_ASIO "Enable Steinberg ASIO SDK for 18ch XR18 Windows Standalone capture" OFF)
set(ASIO_SDK_DIR "" CACHE PATH "Path to Steinberg ASIO SDK root (containing common/iasiodrv.h)")

include(FetchContent)

# JUCE 8
FetchContent_Declare(
    JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG 8.0.4
    GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(JUCE)

# CLAP wrapper (Reaper native CLAP support)
FetchContent_Declare(
    clap_juce_extensions
    GIT_REPOSITORY https://github.com/free-audio/clap-juce-extensions.git
    GIT_TAG main
    GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(clap_juce_extensions)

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

if(ENABLE_FLAC)
    set(BUILD_TESTING OFF CACHE BOOL "" FORCE)
    set(BUILD_PROGRAMS OFF CACHE BOOL "" FORCE)
    set(BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
    set(BUILD_DOCS OFF CACHE BOOL "" FORCE)
    set(INSTALL_MANPAGES OFF CACHE BOOL "" FORCE)
    set(WITH_OGG OFF CACHE BOOL "" FORCE)
    FetchContent_Declare(
        flac
        GIT_REPOSITORY https://github.com/xiph/flac.git
        GIT_TAG 1.4.3
        GIT_SHALLOW TRUE
    )
    FetchContent_MakeAvailable(flac)
endif()

set(LANBRIDGE_ICON_ARGS "")
if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/Assets/LanBridgeIcon.png")
    set(LANBRIDGE_ICON_ARGS
        ICON_BIG "${CMAKE_CURRENT_SOURCE_DIR}/Assets/LanBridgeIcon.png"
        ICON_SMALL "${CMAKE_CURRENT_SOURCE_DIR}/Assets/LanBridgeIcon.png"
    )
endif()

juce_add_plugin(LanBridge
    COMPANY_NAME "BravoUA"
    BUNDLE_ID "com.bravoua.lanbridge"
    IS_SYNTH FALSE
    NEEDS_MIDI_INPUT FALSE
    NEEDS_MIDI_OUTPUT FALSE
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS TRUE
    COPY_PLUGIN_AFTER_BUILD FALSE
    PLUGIN_MANUFACTURER_CODE Brav
    PLUGIN_CODE LanB
    FORMATS VST3 AU Standalone
    PRODUCT_NAME "LanBridge"
    ${LANBRIDGE_ICON_ARGS}
)

clap_juce_extensions_plugin(TARGET LanBridge
    CLAP_ID "com.bravoua.lanbridge"
    CLAP_FEATURES audio-effect utility
)

target_sources(LanBridge PRIVATE
    Source/PluginProcessor.cpp
    Source/PluginEditor.cpp
    Source/Audio/SystemAudioCapture.cpp
    Source/Audio/MultiChannelCapture.cpp
    Source/Codec/AudioCodec.cpp
    Source/Net/UdpAudioTransport.cpp
)

target_include_directories(LanBridge PRIVATE Source)
if(ENABLE_ASIO AND WIN32 AND ASIO_SDK_DIR)
    target_include_directories(LanBridge PRIVATE "${ASIO_SDK_DIR}/common")
    target_compile_definitions(LanBridge PUBLIC JUCE_ASIO=1)
    message(STATUS "ASIO enabled using SDK: ${ASIO_SDK_DIR}")
endif()

target_compile_definitions(LanBridge PUBLIC
    JUCE_WEB_BROWSER=0
    JUCE_USE_CURL=0
    JUCE_VST3_CAN_REPLACE_VST2=0
    LANBRIDGE_DEFAULT_PORT=49160
    LANBRIDGE_DEFAULT_HOST="239.255.10.10"
    LANBRIDGE_DEFAULT_STREAM="Reaper Master"
    LANBRIDGE_ENABLE_FEC=1
    LANBRIDGE_ENABLE_ASRC=1
    LANBRIDGE_ENABLE_DISCOVERY=1
    LANBRIDGE_ENABLE_ENCRYPTION=0
    $<$<PLATFORM_ID:Windows>:NOMINMAX>
    $<$<BOOL:${ENABLE_OPUS}>:LANBRIDGE_HAS_OPUS=1>
    $<$<BOOL:${ENABLE_FLAC}>:LANBRIDGE_HAS_FLAC=1>
)

target_link_libraries(LanBridge
    PRIVATE
        juce::juce_audio_utils
        juce::juce_dsp
        $<$<BOOL:${ENABLE_OPUS}>:opus>
        $<$<BOOL:${ENABLE_FLAC}>:FLAC>
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_lto_flags
        juce::juce_recommended_warning_flags
)

if(WIN32)
    target_link_libraries(LanBridge PRIVATE ws2_32 ole32 uuid)
endif()

if(MSVC)
    target_compile_options(LanBridge PRIVATE /utf-8)
endif()

# Optional native OBS Studio input source plugin
# Only built when precompiled libobs CMake package (headers + .lib/.so/.dylib) is available
if(BUILD_OBS_PLUGIN)
    find_package(libobs QUIET)
    if(libobs_FOUND)
        add_library(obs-lanbridge MODULE
            Source/ObsBridge/obs-lanbridge.c
        )
        target_compile_definitions(obs-lanbridge PRIVATE
            $<$<BOOL:${ENABLE_OPUS}>:LANBRIDGE_HAS_OPUS=1>
            $<$<BOOL:${ENABLE_FLAC}>:LANBRIDGE_HAS_FLAC=1>
        )
        target_link_libraries(obs-lanbridge PRIVATE
            OBS::libobs
            $<$<BOOL:${ENABLE_OPUS}>:opus>
            $<$<BOOL:${ENABLE_FLAC}>:FLAC>
        )
        if(WIN32)
            target_link_libraries(obs-lanbridge PRIVATE ws2_32 iphlpapi)
        endif()
        message(STATUS "Building native OBS plugin target: obs-lanbridge")
    else()
        message(STATUS "Precompiled libobs package not found; VST3/AU/CLAP/Standalone will build without obs-lanbridge.")
    endif()
endif()
