// YouTubeAdblock: this is only the menu switch. A page plugin can't reach inside YouTube's frame, so the work is done by
// twilight.js (main process), which checks this switch and runs assets/youtube-filter.js in each embed as it loads.
Twilight.definePlugin({
  name: 'YouTubeAdblock',
  added: '1.27.0',
  place: 'Privacy',
  desc: 'Removes ads from YouTube videos played inside Discord (applies to the next video you open)',
  vs: 'YouTube videos in Discord play ads',
  start() {},
  stop() {},
});
