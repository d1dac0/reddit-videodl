// Filter rules saved on first install. Edit them on the extension's options page.
globalThis.RVD_DEFAULT_RULES = `! YouTube search: hide recommendation shelves
www.youtube.com##ytd-shelf-renderer.style-scope:has(span:has-text(/For you/i))
www.youtube.com##ytd-shelf-renderer.style-scope:has(span:has-text(/People also watched/i))
www.youtube.com##ytd-shelf-renderer.style-scope:has(span:has-text(/People also search for/i))
www.youtube.com##ytd-shelf-renderer.style-scope:has(span:has-text(/Previously watched/i))
www.youtube.com##ytd-shelf-renderer.style-scope:has(span:has-text(/Explore more/i))
www.youtube.com##ytd-shelf-renderer.style-scope:has(span:has-text(/Related to your search/i))
www.youtube.com##ytd-shelf-renderer.style-scope:has(span:has-text(/From related searches/i))
www.youtube.com##ytd-horizontal-card-list-renderer.ytd-item-section-renderer.style-scope
www.youtube.com##ytd-reel-shelf-renderer.ytd-item-section-renderer.style-scope

! laneros.com classifieds: hide finished and withdrawn listings
laneros.com##div.structItem:has(.structItem-status--classifieds-withdrawn, .structItem-status--classifieds-finished)

! Freelancer project search: hide projects whose bidding period is closed
freelancer.com##app-search-results-projects a:has(fl-project-contest-card p:has-text(/Bidding period closed/i))
`;
