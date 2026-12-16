/** Axiom Academy theme. Load fonts with the URL in tokens.json (fontUrl). */
module.exports = {
  theme: {
    extend: {
      colors: {
        charcoal: '#1C1C1C',
        lime: { DEFAULT: '#C6F432', shadow: '#93B51E' },
        paper: '#F2F2EC',
        ink: '#3A3A38',
        stone: '#8A8A85',
        line: '#DADAD2',
      },
      fontFamily: {
        heading: ['Sora', 'sans-serif'],
        body: ['Questrial', 'sans-serif'],
        arabic: ['Alexandria', 'sans-serif'],
        display: ['Fraunces', 'serif'],
      },
      borderRadius: { input: '12px', card: '24px', pill: '999px' },
    },
  },
};
