/* ============================================================================
   scrollcraft: a scroll-driven interaction runtime (trimmed to what this site uses)
   ----------------------------------------------------------------------------
   Vanilla JS. Zero dependencies. Author real HTML, mark it with data-sc-*, and
   the engine drives it from a single scroll value.

     data-sc-act   pin | flow   (default: flow)
     data-sc-span  viewport-heights of scroll a pinned act owns. Default 1.5.
                   The engine sets the outer height and sticks the first
                   [data-sc-stage] / .sc-stage child.

     Every act exposes a normalized progress p (0..1):
       pinned  p = (y - top) / (height - vh)
       flow    p = (y + vh - top) / (height + vh)
     and publishes it as --sc-p on the act element, so CSS and page JS can read it.

     data-sc-cue="from [to [rampIn [rampOut]]]"
                   opacity/rise keyed to p. One value = enter and hold.
     data-sc-in    flow reveal, fires once on entry via IntersectionObserver
                   (content that re-hides on scroll-up is a defect, not an effect).

   Reduced motion: cues still fade, but translation collapses.
   ========================================================================== */

(function (global) {
  'use strict';

  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var smallMQ = matchMedia('(max-width: 860px)');
  var coarse = matchMedia('(hover: none) and (pointer: coarse)').matches;
  var isMobile = function () { return coarse || smallMQ.matches; };

  var clamp01 = function (x) { return x < 0 ? 0 : x > 1 ? 1 : x; };
  var smooth = function (x) { x = clamp01(x); return x * x * (3 - 2 * x); };

  // =========================================================================
  function mount(root) {
    root = typeof root === 'string' ? document.querySelector(root) : (root || document);

    var acts = [];
    var vh = innerHeight;
    var y = 0;

    // ---- collect acts -----------------------------------------------------
    Array.prototype.forEach.call(root.querySelectorAll('[data-sc-act]'), function (el) {
      var device = el.getAttribute('data-sc-act') || 'flow';
      var pinned = device === 'pin';
      var act = {
        el: el,
        device: device,
        pinned: pinned,
        span: parseFloat(el.getAttribute('data-sc-span')) || (pinned ? 1.5 : 0),
        p: 0, top: 0, height: 0, live: false,
        cues: []
      };

      if (pinned) {
        act.stage = el.querySelector('[data-sc-stage]') || el.querySelector('.sc-stage');
        if (act.stage) act.stage.classList.add('sc-stage');
        el.classList.add('sc-act--pinned');
      }

      Array.prototype.forEach.call(el.querySelectorAll('[data-sc-cue]'), function (c) {
        var nums = (c.getAttribute('data-sc-cue') || '').trim().split(/\s+/).map(parseFloat);
        // rampIn/rampOut are fractions OF THE WINDOW, defaulting to 0.3 each.
        // That leaves a plateau at full opacity in the middle, so a cue is not a
        // triangle that touches opacity 1 for a single instant.
        act.cues.push({
          el: c,
          from: isNaN(nums[0]) ? 0 : nums[0],
          to: nums.length > 1 && !isNaN(nums[1]) ? nums[1] : null,
          rIn: nums.length > 2 && !isNaN(nums[2]) ? clamp01(nums[2]) : 0.3,
          rOut: nums.length > 3 && !isNaN(nums[3]) ? clamp01(nums[3]) : 0.3,
          state: -1
        });
      });

      acts.push(act);
    });

    // ---- flow reveals (fire once) ----------------------------------------
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          e.target.classList.add('sc-in');
          io.unobserve(e.target);
        });
      }, { rootMargin: '0px 0px -12% 0px', threshold: 0.01 });
      Array.prototype.forEach.call(root.querySelectorAll('[data-sc-in]'), function (el) { io.observe(el); });
    } else {
      Array.prototype.forEach.call(root.querySelectorAll('[data-sc-in]'), function (el) { el.classList.add('sc-in'); });
    }

    // ---- layout -----------------------------------------------------------
    function layout() {
      vh = innerHeight;
      acts.forEach(function (a) {
        if (a.pinned) a.el.style.height = (a.span * 100) + 'vh';
      });
      acts.forEach(function (a) {
        var r = a.el.getBoundingClientRect();
        a.top = r.top + scrollY;
        a.height = r.height;
      });
      // A pinned act whose stage is not actually sticky fails silently: the
      // stage just scrolls by while the cues still fire. Any author rule that
      // sets `position` on the stage causes it. Say so.
      acts.forEach(function (a) {
        if (!a.pinned || !a.stage || a.stageChecked) return;
        a.stageChecked = true;
        var pos = getComputedStyle(a.stage).position;
        if (pos !== 'sticky' && pos !== '-webkit-sticky') {
          console.warn('[scrollcraft] act "' + (a.el.id || a.device) + '" will not pin: its stage computes ' +
            'position:' + pos + ', not sticky. Something is overriding .sc-stage.', a.stage);
        }
      });
      read();
    }

    // ---- per-frame scroll read -------------------------------------------
    function read() {
      y = scrollY || pageYOffset;

      for (var i = 0; i < acts.length; i++) {
        var a = acts[i];
        a.p = a.pinned
          ? clamp01((y - a.top) / Math.max(a.height - vh, 1))
          : clamp01((y + vh - a.top) / (a.height + vh));
        a.live = (y > a.top - vh * 1.25) && (y < a.top + a.height + vh * 1.25);
        a.el.style.setProperty('--sc-p', a.p.toFixed(4));

        if (!a.live) {
          // An act that scrolls out of range releases its cues rather than
          // freezing them: a "hold" cue left at opacity 1 stays hit-testable and
          // shows up as a stray headline over a later section. Zero once.
          if (a.parked !== true) {
            for (var z = 0; z < a.cues.length; z++) {
              var pq = a.cues[z];
              pq.el.style.opacity = '0';
              pq.el.style.pointerEvents = 'none';
              pq.state = 0;
            }
            a.parked = true;
          }
          continue;
        }
        a.parked = false;

        for (var c = 0; c < a.cues.length; c++) {
          var q = a.cues[c];
          var vis;
          if (q.to === null) {
            vis = smooth((a.p - q.from) / 0.18);
          } else {
            var win = Math.max(q.to - q.from, 0.001);
            var inEnd = q.from + win * q.rIn;        // full opacity from here
            var outStart = q.to - win * q.rOut;      // starts leaving here
            if (a.p < inEnd) vis = smooth((a.p - q.from) / Math.max(inEnd - q.from, 0.001));
            else if (a.p <= outStart) vis = 1;       // the plateau
            else vis = smooth(1 - (a.p - outStart) / Math.max(q.to - outStart, 0.001));
          }
          vis = clamp01(vis);
          q.el.style.opacity = vis.toFixed(3);
          q.el.style.transform = reduce ? 'none'
            : 'translate3d(0,' + ((1 - vis) * 2.4).toFixed(2) + 'vh,0)';
          var on = vis > 0.5;
          if (on !== (q.state === 1)) { q.state = on ? 1 : 0; q.el.style.pointerEvents = on ? 'auto' : 'none'; }
        }
      }
    }

    // ---- wiring -----------------------------------------------------------
    var ticking = false;
    addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(function () { read(); ticking = false; }); }
    }, { passive: true });

    // Keyboard focus inside a pinned act. The browser's own scroll-into-view
    // parks the focused element barely on screen, where its cue has not opened
    // yet, so focus lands on a control nobody can see. Centre it instead.
    // behavior:'instant' because scrollcraft.css sets scroll-behavior:smooth.
    addEventListener('focusin', function (e) {
      var el = e.target;
      if (!el || !el.closest) return;
      var act = el.closest('[data-sc-act]');
      if (!act || !root.contains(act)) return;
      var cue = el.closest('[data-sc-cue]');
      if (!cue) return;
      if (parseFloat(getComputedStyle(cue).opacity || '1') > 0.85) return;
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    });

    var lastW = innerWidth;
    addEventListener('resize', function () {
      // Ignore URL-bar-only height changes on phones. Relaying out on those
      // makes the page jump under the reader's thumb for no reason.
      if (innerWidth === lastW && isMobile()) { vh = innerHeight; return; }
      lastW = innerWidth;
      layout();
    }, { passive: true });

    // Web fonts change act heights, so measure again once they are in.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);

    layout();
    document.documentElement.classList.add('sc-ready');
  }

  global.ScrollCraft = { mount: mount };
})(window);
