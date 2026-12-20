    const doSkip = () => {
      if (!currentForm()) return;
      stopVoice();
      if (record.action('Skip') === 'Skip') record.dispatch(buildSkip(pq.request));
    };
    const doSend = () => {
      if (!currentForm() || composing || stopVoice(true)) return;
      const f = get();
      switch (record.action()) {
        case 'Next':
          visit(f.active + 1);
          focusRow(get().active, get().cursor[get().active], false);
          break;
        case 'Send':
          record.dispatch(buildAnswer(pq.request, f, questions));
          break;
        case 'Focus': {
          const next = record.form.missing();
          if (next >= 0 && next !== f.active) { visit(next); focusRow(next, get().cursor[next], false); }
          break;
        }
      }
    };
