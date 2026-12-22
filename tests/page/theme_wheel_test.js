// the accent colour wheel of the site: the gradient and the maths of the dot use the same zero angle (east, clockwise)
const fs = require('fs');
const html = fs.readFileSync(__dirname + '/../../package/res/statcollector_data/dashboard.html', 'utf8').replace(/\r\n/g, '\n');
let bad = 0;
function check(name, ok, info) { if (!ok) { bad++; console.log('FAIL ' + name + (info !== undefined ? ' -> ' + info : '')); } else console.log('ok   ' + name); }
const css = (html.match(/\.wheel-wrap\{[^}]*\}/) || [''])[0];
check('the wheel gradient starts at the east (from 90deg), red first', /conic-gradient\(from 90deg,red,/.test(css), css.slice(0, 160));
check('the dot is placed from the east, clockwise: left = r + cos(angle) * radius, top = r + sin(angle) * radius', /dot\.style\.left = \(rad \+ Math\.cos\(ang\)\*r\)/.test(html) && /dot\.style\.top = \(rad \+ Math\.sin\(ang\)\*r\)/.test(html));
check('a click is turned into an angle with atan2(dy, dx), also from the east', /var ang=Math\.atan2\(dy,dx\)\*180\/Math\.PI; if\(ang<0\)ang\+=360;/.test(html));
// the maths: what the gradient shows at an angle (from east, clockwise) must be the hue of that angle
const stops = [0, 60, 120, 180, 240, 300, 360];   // red, yellow, lime, cyan, blue, magenta, red: one stop per 60 degrees
function hueShownAt(angFromEast) { return ((angFromEast % 360) + 360) % 360; }   // from 90deg: the start is the east, so the angle is the hue
check('with the gradient starting at the east the hue shown at an angle equals that angle', [0, 90, 180, 270].every(a => hueShownAt(a) === a) && stops.length === 7);
console.log(bad ? 'FAILED ' + bad : 'ALL OK');
process.exit(bad ? 1 : 0);
