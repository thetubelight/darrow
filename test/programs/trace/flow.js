function classify(n) {
  if (n > 0) {
    return 'positive';
  }
  return n < 0 ? 'negative' : 'zero';
}
function count(list) {
  let total = 0;
  for (const x of list) for (let i = 0; i < x; i++) total++;
  return total;
}
function mutate() {
  const state = { items: [1] };
  read(state);
  state.items.push(2);
  read(state);
}
function read(s) { return s.items.length; }
classify(5); classify(-1); classify(0);
count([2, 3, 0]);
mutate();
