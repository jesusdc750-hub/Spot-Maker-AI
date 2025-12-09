import { MUSIC_STYLES } from '../constants';

let sharedAudioContext: AudioContext | null = null;

const getSharedAudioContext = () => {
  if (!sharedAudioContext) {
    sharedAudioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
  }
  return sharedAudioContext;
}

// Helper to convert raw PCM (Int16) to AudioBuffer
export const pcmToAudioBuffer = (buffer: ArrayBuffer, sampleRate: number = 24000): AudioBuffer => {
  const byteLength = buffer.byteLength;
  const evenByteLength = byteLength - (byteLength % 2);
  const int16Array = new Int16Array(buffer, 0, evenByteLength / 2);
  
  const float32Array = new Float32Array(int16Array.length);
  for (let i = 0; i < int16Array.length; i++) {
    float32Array[i] = int16Array[i] / 32768.0;
  }

  const ctx = getSharedAudioContext();
  const audioBuffer = ctx.createBuffer(1, float32Array.length, sampleRate);
  audioBuffer.getChannelData(0).set(float32Array);
  return audioBuffer;
};

// Decodes an ArrayBuffer (mp3/wav) into an AudioBuffer
export const decodeAudioFile = async (fileBuffer: ArrayBuffer): Promise<AudioBuffer> => {
    const ctx = getSharedAudioContext();
    return await ctx.decodeAudioData(fileBuffer);
};

// Mixes Voice and Music using OfflineAudioContext and returns a WAV Blob
export const mixAudioAndExport = async (
    voiceBuffer: AudioBuffer, 
    musicBuffer: AudioBuffer | null, 
    volume: number
): Promise<Blob> => {
    // 1. Setup Offline Context
    const duration = voiceBuffer.duration; // The mix usually matches voice length
    const sampleRate = 44100;
    const offlineCtx = new OfflineAudioContext(2, sampleRate * duration, sampleRate);

    // 2. Setup Voice Source
    const voiceSource = offlineCtx.createBufferSource();
    voiceSource.buffer = voiceBuffer;
    voiceSource.connect(offlineCtx.destination);
    voiceSource.start(0);

    // 3. Setup Music Source (if exists)
    if (musicBuffer) {
        const musicSource = offlineCtx.createBufferSource();
        musicSource.buffer = musicBuffer;
        musicSource.loop = true;
        
        const gainNode = offlineCtx.createGain();
        gainNode.gain.value = volume;

        musicSource.connect(gainNode);
        gainNode.connect(offlineCtx.destination);
        musicSource.start(0);
    }

    // 4. Render
    const renderedBuffer = await offlineCtx.startRendering();

    // 5. Convert to WAV
    return bufferToWav(renderedBuffer);
};

// Encodes AudioBuffer to WAV format
function bufferToWav(abuffer: AudioBuffer) {
    const numOfChan = abuffer.numberOfChannels;
    const length = abuffer.length * numOfChan * 2 + 44;
    const buffer = new ArrayBuffer(length);
    const view = new DataView(buffer);
    const channels = [];
    let i;
    let sample;
    let offset = 0;
    let pos = 0;
  
    // write WAVE header
    setUint32(0x46464952); // "RIFF"
    setUint32(length - 8); // file length - 8
    setUint32(0x45564157); // "WAVE"
  
    setUint32(0x20746d66); // "fmt " chunk
    setUint32(16); // length = 16
    setUint16(1); // PCM (uncompressed)
    setUint16(numOfChan);
    setUint32(abuffer.sampleRate);
    setUint32(abuffer.sampleRate * 2 * numOfChan); // avg. bytes/sec
    setUint16(numOfChan * 2); // block-align
    setUint16(16); // 16-bit (hardcoded in this simple encoder)
  
    setUint32(0x61746164); // "data" - chunk
    setUint32(length - pos - 4); // chunk length
  
    // write interleaved data
    for(i = 0; i < abuffer.numberOfChannels; i++)
      channels.push(abuffer.getChannelData(i));
  
    while(pos < abuffer.length) {
      for(i = 0; i < numOfChan; i++) {             // interleave channels
        sample = Math.max(-1, Math.min(1, channels[i][pos])); // clamp
        sample = (0.5 + sample < 0 ? sample * 32768 : sample * 32767)|0; // scale to 16-bit signed int
        view.setInt16(offset, sample, true);          // write 16-bit sample
        offset += 2;
      }
      pos++;
    }
  
    return new Blob([buffer], { type: "audio/wav" });
  
    function setUint16(data: number) {
      view.setUint16(offset, data, true);
      offset += 2;
    }
  
    function setUint32(data: number) {
      view.setUint32(offset, data, true);
      offset += 4;
    }
}

// Procedural Music Generator
export const generateBackingTrack = async (styleId: string, duration: number): Promise<AudioBuffer> => {
  const ctx = getSharedAudioContext();
  const sampleRate = ctx.sampleRate;
  const length = sampleRate * Math.max(duration, 5); // Minimum 5s
  const buffer = ctx.createBuffer(2, length, sampleRate); // Stereo
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const style = MUSIC_STYLES.find(s => s.id === styleId) || MUSIC_STYLES[0];
  const bpm = style.bpm;
  const secondsPerBeat = 60 / bpm;
  const totalBeats = Math.ceil(duration / secondsPerBeat) + 2; // Add buffer beats

  // --- INSTRUMENTS ---

  const addKick = (time: number, vol = 1.0) => {
    const startSample = Math.floor(time * sampleRate);
    const endSample = Math.floor((time + 0.3) * sampleRate);
    if (startSample >= length) return;
    
    for (let i = startSample; i < Math.min(endSample, length); i++) {
      const t = (i - startSample) / sampleRate;
      const freq = 150 * Math.exp(-15 * t); // Pitch drop
      const amp = Math.exp(-5 * t); // Amplitude decay
      const wave = Math.sin(2 * Math.PI * freq * t);
      left[i] += wave * amp * 0.8 * vol;
      right[i] += wave * amp * 0.8 * vol;
    }
  };

  const addSnare = (time: number, vol = 1.0) => {
    const startSample = Math.floor(time * sampleRate);
    const endSample = Math.floor((time + 0.2) * sampleRate);
    if (startSample >= length) return;

    for (let i = startSample; i < Math.min(endSample, length); i++) {
      const t = (i - startSample) / sampleRate;
      const noise = (Math.random() * 2 - 1) * Math.exp(-10 * t); // White noise with decay
      const tone = Math.sin(2 * Math.PI * 200 * t) * Math.exp(-8 * t); // Body
      const val = (noise * 0.7 + tone * 0.3) * 0.6 * vol;
      left[i] += val;
      right[i] += val;
    }
  };

  const addHiHat = (time: number, vol = 1.0, open = false) => {
    const decay = open ? 10 : 30;
    const startSample = Math.floor(time * sampleRate);
    const endSample = Math.floor((time + (open ? 0.3 : 0.1)) * sampleRate);
    if (startSample >= length) return;

    for (let i = startSample; i < Math.min(endSample, length); i++) {
      const t = (i - startSample) / sampleRate;
      const noise = (Math.random() * 2 - 1);
      const val = noise * Math.exp(-decay * t) * 0.3 * vol;
      left[i] += val;
      right[i] += val;
    }
  };

  const addBassTone = (time: number, freq: number, dur: number, vol = 0.5) => {
    const startSample = Math.floor(time * sampleRate);
    const endSample = Math.floor((time + dur) * sampleRate);
    if (startSample >= length) return;
    
    for (let i = startSample; i < Math.min(endSample, length); i++) {
        const t = (i - startSample) / sampleRate;
        // Simple triangle/sine mix for bass/tuba
        const wave = (Math.sin(2 * Math.PI * freq * t) + (Math.abs((t * freq * 2) % 2 - 1) - 0.5) * 0.5); 
        const envelope = Math.min(t * 10, 1) * Math.exp(-3 * t);
        left[i] += wave * envelope * vol;
        right[i] += wave * envelope * vol;
    }
  };

  const addPercussion = (time: number, freq: number, type: 'cowbell'|'conga'|'guiro', vol = 0.5) => {
    const startSample = Math.floor(time * sampleRate);
    const endSample = Math.floor((time + 0.2) * sampleRate);
    if (startSample >= length) return;

    for (let i = startSample; i < Math.min(endSample, length); i++) {
        const t = (i - startSample) / sampleRate;
        let wave = 0;
        if (type === 'cowbell') {
             // Square wave metallic
             wave = (Math.sin(2 * Math.PI * freq * t) > 0 ? 1 : -1) * Math.exp(-20 * t);
        } else if (type === 'conga') {
             // Sine with pitch drop
             const f = freq * (1 - t * 2);
             wave = Math.sin(2 * Math.PI * f * t) * Math.exp(-10 * t);
        } else if (type === 'guiro') {
             // Noise burst
             wave = (Math.random() * 2 - 1) * Math.exp(-40 * t);
        }
        left[i] += wave * vol;
        right[i] += wave * vol;
    }
  };

  // --- PATTERN GENERATION ---

  for (let beat = 0; beat < totalBeats; beat++) {
    const time = beat * secondsPerBeat;
    
    if (styleId === 'hiphop') {
         // Boom Bap: Kick on 1, 1.75, 3. Snare 2, 4.
         if (beat % 4 === 0) addKick(time);
         if (beat % 4 === 1.75) addKick(time); // Syncopated kick
         if (beat % 4 === 2) addSnare(time);
         if (beat % 4 === 2.5) addKick(time, 0.6); // Ghost kick
         if (beat % 4 === 3) addSnare(time, 0.2); // Ghost snare
         if (beat % 4 === 0) addKick(time);
         
         // HiHats 8ths
         addHiHat(time, 0.7);
         addHiHat(time + secondsPerBeat * 0.5, 0.5);

         // Sub Bass
         if (beat % 4 === 0) addBassTone(time, 45, 0.5, 0.4);

    } else if (styleId === 'salsa') {
        // Clave 2-3 approx
        // Cowbell on quarters
        addPercussion(time, 600, 'cowbell', 0.2);
        
        // Conga slap 2, 4 (approx)
        if (beat % 2 !== 0) addPercussion(time, 300, 'conga', 0.5);
        
        // Bass Tumbao on 2.5 ("and" of 2) and 4
        const tumbaoTime = time + secondsPerBeat * 0.5;
        if (beat % 2 === 1) addBassTone(tumbaoTime, 60, 0.2, 0.4);
        if (beat % 4 === 3) addBassTone(time + secondsPerBeat * 0.5, 80, 0.2, 0.4);

        // Clave clicks
        if (beat % 4 === 0) addPercussion(time, 800, 'cowbell', 0.6);
        if (beat % 4 === 1.5) addPercussion(time, 800, 'cowbell', 0.6);

    } else if (styleId === 'merengue') {
        // Driving Kick 1,2,3,4
        addKick(time, 0.9);
        
        // Fast Guiro/Snare 16ths
        addPercussion(time, 0, 'guiro', 0.3);
        addPercussion(time + secondsPerBeat * 0.25, 0, 'guiro', 0.2);
        addPercussion(time + secondsPerBeat * 0.5, 0, 'guiro', 0.4);
        addPercussion(time + secondsPerBeat * 0.75, 0, 'guiro', 0.2);

        // Simple bass root
        if (beat % 2 === 0) addBassTone(time, 60, 0.1, 0.5);

    } else if (styleId === 'banda') {
        // Tuba on 1 and 3
        if (beat % 2 === 0) {
            addBassTone(time, 50, 0.4, 0.6); // Deep Tuba
            addKick(time, 0.7); // Tambora
        }
        
        // Snare/Tarola on 2 and 4
        if (beat % 2 !== 0) {
            addSnare(time, 0.8);
            // Little roll
            addSnare(time + secondsPerBeat * 0.75, 0.4);
        }

        // Cymbals on 1
        if (beat % 4 === 0) addHiHat(time, 0.5, true);

    } else if (styleId === 'urban') {
        // Reggaeton
        addKick(time);
        addSnare(time + secondsPerBeat * 0.75); // Syncopated Dembow snare
        if (beat % 2 !== 0) addKick(time + secondsPerBeat * 0.5);
        addBassTone(time, 50, 0.2, 0.3);

    } else if (styleId === 'electronic') {
        // House
        addKick(time);
        addHiHat(time + secondsPerBeat * 0.5, 0.8, true); // Open hat
        if (beat % 2 !== 0) addSnare(time);
        addBassTone(time + secondsPerBeat * 0.5, 55, 0.2, 0.4); // Offbeat bass

    } else if (styleId === 'cinematic') {
        // Orchestral hits
        if (beat % 4 === 0) {
            addKick(time, 0.8);
            addBassTone(time, 40, 1.0, 0.6);
        }
        addHiHat(time, 0.3); // Ticking clock
    } else {
        // Pop
        addKick(time);
        if (beat % 2 !== 0) addSnare(time);
        addHiHat(time + secondsPerBeat * 0.5);
        if (beat % 4 === 0) addBassTone(time, 65, 0.4, 0.3);
    }
  }

  // Limiter / Clipper to prevent distortion
  for (let i = 0; i < length; i++) {
    left[i] = Math.max(-0.9, Math.min(0.9, left[i]));
    right[i] = Math.max(-0.9, Math.min(0.9, right[i]));
  }

  return buffer;
};