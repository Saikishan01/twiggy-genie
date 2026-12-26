// Only one of speech playback and microphone capture can be active at once.
export function conversation(browser, status, submit) {
  const Recognition =
    browser.SpeechRecognition || browser.webkitSpeechRecognition;
  const synth = browser.speechSynthesis;
  let active = false,
    generation = 0,
    mic,
    timer,
    speaking;
  const show = (message) => status(active, message);

  function stop(message = "Voice off. Tap to talk again.") {
    generation++;
    active = false;
    clearTimeout(timer);
    if (mic) mic.abort();
    mic = null;
    if (speaking) synth.cancel();
    speaking = null;
    show(message);
  }

  function listen() {
    const turn = ++generation;
    let heard = "";
    try {
      mic = new Recognition();
      mic.lang = "en-IN";
      mic.continuous = false;
      mic.interimResults = false;
      show("Starting microphone…");
      mic.onstart = () => {
        if (turn === generation) show("Listening… Speak now.");
      };
      mic.onresult = (e) => {
        if (turn !== generation || heard) return;
        const result = e.results[e.resultIndex || 0];
        if (result.isFinal) heard = result[0].transcript.trim();
      };
      mic.onerror = (e) => {
        if (turn !== generation) return;
        stop(
          {
            "not-allowed":
              "Allow microphone access in browser settings, or type here.",
            "service-not-allowed":
              "Speech recognition is blocked. Try another browser or type here.",
            "no-speech": "I didn’t hear anything. Tap to try again.",
            "audio-capture": "Microphone unavailable. You can still type.",
            network:
              "Speech service unavailable. Try again or type your order.",
          }[e.error] || "I couldn’t hear you. Tap to retry or type instead.",
        );
      };
      mic.onend = () => {
        if (turn !== generation) return;
        clearTimeout(timer);
        mic = null;
        if (!heard) return stop("I didn’t catch that. Tap to try again.");
        if (/^(stop|end voice|stop listening)[.!?]*$/i.test(heard))
          return stop();
        generation++;
        show("Genie is checking…");
        submit(heard);
      };
      timer = setTimeout(
        () => stop("Voice timed out. Tap to try again."),
        30000,
      );
      mic.start();
    } catch {
      stop("Couldn’t start the microphone. Tap to retry or type instead.");
    }
  }

  function speak(text, again) {
    if (!synth || !browser.SpeechSynthesisUtterance)
      return stop("Audio unavailable. Read my reply above and type below.");
    const turn = ++generation;
    const failed = () => {
      if (turn === generation)
        stop("Playback unavailable. Tap Read aloud or type your reply.");
    };
    try {
      speaking = new browser.SpeechSynthesisUtterance(
        text
          .replace(/₹([\d,]+)/g, "$1 rupees")
          .replace(/(\d+) min\b/g, "$1 minutes")
          .replace(/[•·×]/g, ", "),
      );
      speaking.lang = "en-IN";
      speaking.onerror = failed;
      speaking.onend = () => {
        if (turn !== generation) return;
        clearTimeout(timer);
        speaking = null;
        if (!again) return stop();
        timer = setTimeout(listen, 400);
      };
      show("Genie is speaking…");
      timer = setTimeout(failed, 45000);
      synth.speak(speaking);
    } catch {
      failed();
    }
  }
  return {
    get active() {
      return active;
    },
    stop,
    start(greeting) {
      if (!Recognition)
        return stop(
          "Voice input isn’t supported here. Try Chrome or type below.",
        );
      active = true;
      if (greeting && synth && browser.SpeechSynthesisUtterance)
        speak(greeting, true);
      else listen();
    },
    reply(text, again) {
      if (active) speak(text, again);
    },
    replay(text) {
      stop();
      active = true;
      speak(text, false);
    },
  };
}
