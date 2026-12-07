// Drive the same control a reader sees. Large or filtered option sets retain
// native typeahead; a short set always exposes its visible radio buttons.
async function chooseOption(field, choice) {
  await field.waitFor({state:'attached'});
  if (!await field.evaluate(select=>select.hasAttribute('data-choice-model'))) {
    await field.selectOption(choice);
    return;
  }
  const value = typeof choice==='object' ? await field.locator('option').nth(choice.index).getAttribute('value') : choice;
  const button = field.locator('xpath=following-sibling::library-segments[1]').getByRole('radio').and(
    field.page().locator('button[value='+JSON.stringify(value)+']')
  );
  await button.click();
}
module.exports={chooseOption};
