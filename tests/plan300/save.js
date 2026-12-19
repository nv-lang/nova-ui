    document.querySelector('[data-action="save"]').onclick = e => {
        const name = document.querySelector('.ui-row span').textContent
        e.target.textContent = `Saved: ${name}`
    }
