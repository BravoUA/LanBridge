#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <cmath>

LanBridgeAudioProcessor::LanBridgeAudioProcessor()
    : AudioProcessor(BusesProperties()
        .withInput("Input", juce::AudioChannelSet::stereo(), true)
        .withOutput("Output", juce::AudioChannelSet::stereo(), true)),
      apvts(*this, nullptr, "PARAMS", createParams()) {}

LanBridgeAudioProcessor::~LanBridgeAudioProcessor() {
    transport.stopTransport();
}

juce::AudioProcessorValueTreeState::ParameterLayout LanBridgeAudioProcessor::createParams() {
    std::vector<std::unique_ptr<juce::RangedAudioParameter>> p;
    p.push_back(std::make_unique<juce::AudioParameterChoice>("mode", "Mode", juce::StringArray{"TX Sender", "RX Receiver"}, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("codec", "Codec", juce::StringArray{"PCM24", "PCM16", "FLAC", "Opus"}, 0));
    p.push_back(std::make_unique<juce::AudioParameterInt>("bitrate", "Opus Bitrate (kbps)", 64, 512, 256));
    p.push_back(std::make_unique<juce::AudioParameterFloat>("gain", "Trim Gain (dB)", -24.0f, 12.0f, 0.0f));
    p.push_back(std::make_unique<juce::AudioParameterBool>("mute", "Mute Stream", false));
    p.push_back(std::make_unique<juce::AudioParameterBool>("fec", "Forward Error Correction", true));
    p.push_back(std::make_unique<juce::AudioParameterBool>("asrc", "Clock Drift ASRC", true));
    return { p.begin(), p.end() };
}

void LanBridgeAudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock) {
    const int maxChannels = juce::jmax(2, getTotalNumInputChannels());
    interleavedScratch_.assign(static_cast<size_t>(samplesPerBlock * maxChannels * 2), 0.0f);

    lanbridge::CodecSettings settings;
    settings.codec = lanbridge::CodecId::PCM24;
    settings.sampleRate = static_cast<uint32_t>(sampleRate);
    settings.channels = static_cast<uint8_t>(juce::jmin(maxChannels, 2));
    settings.opusBitrateBps = 256000;
    settings.flacCompressionLevel = 1;
    settings.enableFec = true;

    const char* psk = nullptr;
    transport.startSender("239.255.10.10", 49160, settings, true, psk);
}

void LanBridgeAudioProcessor::releaseResources() {
    transport.stopTransport();
}

bool LanBridgeAudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const {
    return layouts.getMainInputChannelSet() == layouts.getMainOutputChannelSet()
        && (layouts.getMainOutputChannelSet() == juce::AudioChannelSet::mono()
         || layouts.getMainOutputChannelSet() == juce::AudioChannelSet::stereo());
}

void LanBridgeAudioProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer&) {
    juce::ScopedNoDenormals noDenormals;

    const int numSamples = buffer.getNumSamples();
    const int numChannels = buffer.getNumChannels();
    const float gainLinear = juce::Decibels::decibelsToGain(apvts.getRawParameterValue("gain")->load());
    const bool muted = apvts.getRawParameterValue("mute")->load() > 0.5f;
    const bool isTx = apvts.getRawParameterValue("mode")->load() < 0.5f;

    float peakL = 0.0f, peakR = 0.0f;
    double sumLR = 0.0, sumLL = 0.0, sumRR = 0.0;

    if (isTx) {
        for (int s = 0; s < numSamples; ++s) {
            float l = 0.0f, r = 0.0f;
            for (int ch = 0; ch < numChannels; ++ch) {
                const float v = muted ? 0.0f : buffer.getSample(ch, s) * gainLinear;
                interleavedScratch_[static_cast<size_t>(s * numChannels + ch)] = v;
                if (ch == 0) { l = v; peakL = juce::jmax(peakL, std::abs(v)); }
                if (ch == 1) { r = v; peakR = juce::jmax(peakR, std::abs(v)); }
            }
            sumLR += static_cast<double>(l) * r;
            sumLL += static_cast<double>(l) * l;
            sumRR += static_cast<double>(r) * r;
        }
        transport.pushAudioInterleaved(interleavedScratch_.data(), numSamples, numChannels);
    } else {
        transport.pullAudioInterleaved(interleavedScratch_.data(), numSamples, numChannels);
        for (int s = 0; s < numSamples; ++s) {
            float l = 0.0f, r = 0.0f;
            for (int ch = 0; ch < numChannels; ++ch) {
                const float v = muted ? 0.0f : interleavedScratch_[static_cast<size_t>(s * numChannels + ch)] * gainLinear;
                buffer.setSample(ch, s, v);
                if (ch == 0) { l = v; peakL = juce::jmax(peakL, std::abs(v)); }
                if (ch == 1) { r = v; peakR = juce::jmax(peakR, std::abs(v)); }
            }
            sumLR += static_cast<double>(l) * r;
            sumLL += static_cast<double>(l) * l;
            sumRR += static_cast<double>(r) * r;
        }
    }

    const double denom = std::sqrt(sumLL * sumRR);
    const float corr = denom > 1e-9 ? static_cast<float>(sumLR / denom) : 1.0f;

    meterPeakL.store(peakL, std::memory_order_relaxed);
    meterPeakR.store(peakR, std::memory_order_relaxed);
    meterCorrelation.store(corr, std::memory_order_relaxed);
}

juce::AudioProcessorEditor* LanBridgeAudioProcessor::createEditor() {
    return new LanBridgeAudioProcessorEditor(*this);
}

void LanBridgeAudioProcessor::getStateInformation(juce::MemoryBlock& destData) {
    if (auto xml = apvts.copyState().createXml())
        copyXmlToBinary(*xml, destData);
}

void LanBridgeAudioProcessor::setStateInformation(const void* data, int sizeInBytes) {
    if (auto xml = getXmlFromBinary(data, sizeInBytes))
        apvts.replaceState(juce::ValueTree::fromXml(*xml));
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() {
    return new LanBridgeAudioProcessor();
}
