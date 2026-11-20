const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const load = require('./helpers/load-tsx.cjs');
const jsx = (type, props) => ({type, props});
function render(type) {
 const {VerifiedBadge} = load(path.join(__dirname,'../components/VerifiedBadge.tsx'), {
  react: {useId:()=> 'test-badge'},
  'react/jsx-runtime': {jsx,jsxs:jsx},
  'react-native': {View:'View', Text:'Text'},
  'react-native-svg': {__esModule:true,default:'Svg',Defs:'Defs',LinearGradient:'LinearGradient',Path:'Path',Stop:'Stop'},
  '@/lib/verified': {useVerifiedBadgeType:()=>type},
  '@/components/OfficialBadge': {__esModule:true,default:'OfficialBadge'},
 });
 return VerifiedBadge({userId:'approved-user'});
}
function nodes(node, type) {
 if (!node || typeof node !== 'object') return [];
 const children = [].concat(node.props?.children ?? []);
 return [...(node.type===type?[node]:[]),...children.flatMap(child=>nodes(child,type))];
}
test('an approved white identity renders a light disc with a dark check',()=>{
 const tree=render('white');
 assert.match(tree.props.accessibilityLabel,/White badge/);
 assert.equal(tree.props.style.backgroundColor,'#f8fafc');
 assert.equal(tree.props.style.borderRadius,9);
 assert.equal(nodes(tree,'Text')[0].props.style.color,'#0f1419');
 assert.equal(nodes(tree,'Text')[0].props.children,'✓');
 assert.equal(nodes(tree,'Path').length,0);
 assert.equal(nodes(tree,'Stop').length,0);
});
test('blue identity retains the blue disc and unknown identity receives no invented badge',()=>{
 const blue=render('blue');
 assert.equal(blue.props.style.backgroundColor,'#1d9bf0');
 assert.equal(nodes(blue,'Text')[0].props.style.color,'#ffffff');
 assert.equal(render(null),null);
});
