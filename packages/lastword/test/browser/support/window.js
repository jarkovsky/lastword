/**
 * What the editor draws for something in the window that is not whole in it, and each card that lies over the words it is
 * about, in words. What belongs to an element that is scrolled out of the window goes with it, and is left out.
 */
export const outOfWindow = (page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const problems = [];
    /** Notes the edges of the window that cut a part. `of` is the element it belongs to: an outline is cut where that is. */
    const check = (name, part, of) => {
      const box = part.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(part).visibility === 'hidden') return;
      const cut = Object.entries({ top: box.top, left: box.left, right: width - box.right, bottom: height - box.bottom }).filter(([, room]) => room < -0.5);
      const own = of && { top: of.top, left: of.left, right: width - of.right, bottom: height - of.bottom };
      const edges = cut.filter(([edge]) => name !== 'outline' || !own || own[edge] >= 0).map(([edge, room]) => `${edge} by ${Math.round(-room)}`);
      if (edges.length) problems.push(`${name} is cut at the ${edges.join(' and the ')}`);
    };
    /** The buttons of a part that are to be reached without a scroll. */
    const buttons = (name, root) => {
      for (const button of root.querySelectorAll('button')) {
        let scrolls = false;
        for (let over = button.parentElement; over; over = over.parentElement) scrolls ||= over.scrollHeight > over.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(over).overflowY);
        if (!scrolls) check(`"${button.innerText.trim() || button.title || button.className}" of ${name}`, button);
      }
    };
    const overlap = (one, other) => one.left < other.right && one.right > other.left && one.top < other.bottom && one.bottom > other.top;
    const words = (element) => {
      const range = document.createRange();
      const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const lines = [];
      while (walk.nextNode()) {
        range.selectNodeContents(walk.currentNode);
        lines.push(...range.getClientRects());
      }
      return lines.filter((line) => line.width > 2 && line.height > 2);
    };

    for (const pin of document.querySelectorAll('last-word-pin')) {
      if (pin.style.display === 'none') continue;
      const number = pin.style.positionAnchor?.replace('--lw-pin-', '');
      const element = number ? document.querySelector(`[data-lw-pin="${number}"]`) : null;
      const of = element?.getBoundingClientRect();
      if (of && !overlap(of, { left: 0, top: 0, right: width, bottom: height })) continue;
      for (const part of pin.shadowRoot.children) {
        const name = ['sheet', 'popover', 'marker', 'outline', 'tag'].find((one) => part.classList.contains(one));
        // A picture that is laid over an element is as large as the element.
        if (!name) continue;
        check(name, part, of);
        if (name !== 'sheet' && name !== 'popover') continue;
        buttons(name, part);
        if (element && words(element).some((line) => overlap(line, part.getBoundingClientRect()))) problems.push(`${name} lies over the words of ${element.localName}`);
      }
    }
    const root = document.querySelector('last-word-root').shadowRoot;
    for (const name of ['dock', 'rail', 'menu', 'tip', 'toast']) for (const part of root.querySelectorAll(`.${name}`)) check(name, part);
    buttons('dock', root.querySelector('.dock'));
    return problems;
  });
