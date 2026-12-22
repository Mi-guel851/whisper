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
test('an approved white identity renders a flat white seal with a transparent tick',()=>{
 const tree=render('white');
 assert.match(tree.props.accessibilityLabel,/White badge/);
 assert.equal(nodes(tree,'Path')[0].props.fill,'#ffffff');
 assert.equal(nodes(tree,'Path')[0].props.fillRule,'evenodd');
 assert.equal(nodes(tree,'Path').length,1);
 assert.equal(nodes(tree,'LinearGradient').length,0);
 assert.equal(nodes(tree,'Circle').length,0);
});
test('blue identity retains blue artwork and unknown identity receives no invented badge',()=>{
 assert.equal(nodes(render('blue'),'Path')[0].props.fill,'#1d9bf0');
 assert.equal(render(null),null);
});
