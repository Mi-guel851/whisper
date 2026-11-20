const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const load = require('./helpers/load-tsx.cjs');
const jsx = (type, props) => ({type, props});
function render(type) {
 const {VerifiedBadge} = load(path.join(__dirname,'../components/VerifiedBadge.tsx'), {
  react: {useId:()=> 'test-badge'},
  'react/jsx-runtime': {jsx,jsxs:jsx},
  'react-native': {View:'View'},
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
test('an approved white identity renders a white scalloped badge with a contrasting tick',()=>{
 const tree=render('white');
 assert.match(tree.props.accessibilityLabel,/White badge/);
 assert.equal(nodes(tree,'Stop')[0].props.stopColor,'#ffffff');
 assert.equal(nodes(tree,'Path')[1].props.stroke,'#172033');
 assert.equal(nodes(tree,'Circle').length,0);
});
test('blue identity retains blue artwork and unknown identity receives no invented badge',()=>{
 assert.equal(nodes(render('blue'),'Stop')[0].props.stopColor,'#38bdf8');
 assert.equal(render(null),null);
});
