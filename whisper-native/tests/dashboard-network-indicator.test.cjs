const test=require('node:test');const assert=require('node:assert/strict');const path=require('node:path');const load=require('./helpers/load-tsx.cjs');
function badge(network){let reads=0;const jsx=(type,props)=>({type,props});
 const api=load(path.join(__dirname,'../components/NetworkChip.tsx'),{
  react:{__esModule:true,default:{memo:f=>f}},'react/jsx-runtime':{jsx,jsxs:jsx},
  'react-native':{View:'View',Text:'Text',StyleSheet:{create:x=>x}},
  '@/components/glass/GlassSurface':{GlassPill:'Pill'},
  '@/lib/net':{useNetworkState(){reads++;return network}},
  '@/lib/theme':{COLORS:{},RADIUS:{pill:99},useStyles:f=>f()},
 });return {render:p=>api.NetworkChip(p),reads:()=>reads};}
test('legacy/global placements show nothing and do not subscribe to network state',()=>{
 const b=badge('offline');assert.equal(b.render({}),null);assert.equal(b.reads(),0);
});
test('the explicit dashboard placement shows Offline, then disappears online',()=>{
 let b=badge('offline'),node=b.render({dashboard:true});assert.equal(node.type(node.props).props.accessibilityLabel,'Offline');
 b=badge('online');node=b.render({dashboard:true});assert.equal(node.type(node.props),null);
});
