/** Nothing in these assertions talks to the network. */
module.exports = { supabase: { from: () => ({ select: () => ({ in: async () => ({ data: [], error: null }) }) }) } };
