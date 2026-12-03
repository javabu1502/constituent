// The same page is served at /dashboard/actions and /dashboard/steps. A
// browser that cached an earlier redirect between the two must not loop, so
// neither path redirects to the other.
export { default, metadata } from '../actions/page';
