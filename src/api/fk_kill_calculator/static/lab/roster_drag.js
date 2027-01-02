// マウスはカード全体、タッチは左のグリップだけでドラッグする。
// ふつうの横スクロールと区別し、指定の場所で離したときに限って編成を変更する。
function inside(el,x,y) {
  const r = el.getBoundingClientRect();
  return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
}

export function installDrag(strip,drop,moveMember,removeMember) {
  // グリップをつかんだ指の移動だけは慣性スクロールにしない。フリック直後の
  // 「元に戻す」への最初のタップがスクロール停止に消費されるのを防ぐ。
  for (const grip of strip.querySelectorAll(".grip")) {
    grip.addEventListener("touchmove",e => { if (e.cancelable) e.preventDefault(); },{passive:false});
  }
  strip.addEventListener("pointerdown",start => {
    const source = start.target.closest(".op-tile,.unit-head");
    if (!source || !start.isPrimary || start.button !== 0) return;
    if (start.pointerType !== "mouse" && !start.target.closest(".grip")) return;
    const idx = Number(source.dataset.idx);
    const group = source.closest(".unit-card") ?? source.closest(".roster-pair") ?? source.closest(".roster-member");
    const deck = strip.parentElement;
    const session = new AbortController();
    const options = {signal:session.signal};
    let ghost, marker, frame, x, y, to, discard;
    function begin() {
      ghost = document.createElement("div");
      ghost.className = "roster-ghost";
      ghost.textContent = source.querySelector(".tile-name").textContent + " " + (source.querySelector(".tile-skill")?.textContent ?? "");
      ghost.setAttribute("aria-hidden","true");
      document.body.append(ghost);
      deck.classList.add("dragging");
      group.classList.add("drag-source");
      source.setPointerCapture(start.pointerId);
    }
    function aim() {
      cancelAnimationFrame(frame);
      if (!source.isConnected) return cancel();
      marker?.classList.remove("insert-left","insert-right");
      ghost.style.left = Math.max(4,Math.min(x - 24,document.body.clientWidth - ghost.offsetWidth - 4)) + "px";
      ghost.style.top = Math.max(4,y - ghost.offsetHeight - 9) + "px";
      // ドロップ先は編成の下のごみ箱だけ。上の「外す」はクリック／タップ専用。
      discard = inside(drop,x,y);
      drop.classList.toggle("drop-ready",discard);
      to = idx;
      if (discard || !inside(strip,x,y)) return;
      const r = strip.getBoundingClientRect();
      const left = strip.scrollLeft;
      if (x < r.left + 20) strip.scrollLeft -= 7;
      else if (x > r.right - 20) strip.scrollLeft += 7;
      if (strip.scrollLeft !== left) frame = requestAnimationFrame(aim);
      const tiles = [...strip.children];
      const insertion = tiles.filter(tile => {
        const rect = tile.getBoundingClientRect();
        return x >= rect.left + rect.width / 2;
      }).length;
      const from = tiles.indexOf(group);
      marker = tiles[insertion > from ? insertion - 1 : insertion];
      to = marker === group ? idx : Number(marker.querySelector(".op-tile").dataset.idx);
      if (to === idx) return;
      marker.classList.add(to < idx ? "insert-left" : "insert-right");
    }
    function move(e) {
      if (e.pointerId !== start.pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!ghost) {
        if (Math.hypot(x-start.clientX,y-start.clientY) < 7 || !source.isConnected) return;
        begin();
      }
      aim();
    }
    function cancel() {
      session.abort();
      cancelAnimationFrame(frame);
      if (!ghost) return;
      ghost.remove();
      group.classList.remove("drag-source");
      deck.classList.remove("dragging");
      drop.classList.remove("drop-ready");
      marker?.classList.remove("insert-left","insert-right");
      if (source.hasPointerCapture(start.pointerId)) source.releasePointerCapture(start.pointerId);
      // pointerup 後の合成クリックで意図せずメンバーを切り替えない。
      const blockClick = e => { e.preventDefault(); e.stopPropagation(); };
      source.addEventListener("click",blockClick,{capture:true,once:true});
      setTimeout(() => source.removeEventListener("click",blockClick,true),0);
    }
    function finish(e) {
      if (e.pointerId !== start.pointerId) return;
      if (!ghost || !source.isConnected) return cancel();
      move(e);
      cancel();
      if (discard) removeMember(idx);
      else if (to !== idx) moveMember(idx,to);
    }
    window.addEventListener("pointermove",move,options);
    window.addEventListener("pointerup",finish,options);
    window.addEventListener("pointercancel",e => { if (e.pointerId === start.pointerId) cancel(); },options);
    source.addEventListener("lostpointercapture",e => { if (e.target === source) cancel(); },options);
    window.addEventListener("blur",cancel,options);
    window.addEventListener("keydown",e => { if (e.key === "Escape") cancel(); },options);
  });
}
