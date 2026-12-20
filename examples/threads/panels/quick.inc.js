    const pendingQuestion = target?.pendingQuestion;
    refreshQuick = null;
    if (pendingQuestion?.questions.length === 1 && !pendingQuestion.questions[0].multiSelect) {
      const question = pendingQuestion.questions[0];
      const opening = answers.find(panel.id);
      const options = question.options.map((option, index) => {
        const button = h(doc, 'button', { type: 'button', class: 'link-btn', text: option.label, title: option.description });
        button.addEventListener('click', () => {
          if (!button.isConnected || !sideEditor.owns(owner) || !opening ||
              opening !== answers.find(panel.id) || opening.action('Skip') !== 'Skip') return;
          opening.input('choose', 0, index);
          opening.dispatch({request:pendingQuestion.request,skipped:false,
            answers:[{index:0,selected:[option.label],other:''}]});
        });
        return button;
      });
      refreshQuick = () => {
        const disabled = !opening || !sideEditor.owns(owner) || opening.action('Skip') !== 'Skip';
        for (const option of options) option.disabled = disabled;
      };
      refreshQuick();
      rows.push(h(doc, 'div', { class: 'side-chat-question' }, h(doc, 'p', { text: question.question }), ...options));
    }
